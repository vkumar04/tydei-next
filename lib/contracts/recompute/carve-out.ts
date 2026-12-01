import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  persistTermAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import { calculateCarveOut } from "@/lib/rebates/engine/carve-out"
import { buildCarveOutLines } from "@/lib/contracts/carve-out-lines"
import type {
  CarveOutConfig,
  PeriodData,
  PurchaseRecord,
} from "@/lib/rebates/engine/types"
import { AUTO_CARVE_OUT_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import {
  buildAccrualWindows,
  stubWindowNote,
} from "@/lib/contracts/recompute/accrual-windows"
import { carveOutBasisWhere } from "@/lib/contracts/accrual-spend-filter"

interface CarveOutTermLike {
  id: string
  evaluationPeriod: string | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
}

export async function computeCarveOutAccrualForTerm(input: {
  contractId: string
  vendorId: string | null
  vendorIds?: string[]
  facilityId: string
  facilityIds?: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  isTieIn?: boolean
  term: CarveOutTermLike
}): Promise<AccrualWrite> {
  const { contractId, vendorId, facilityId, term, isTieIn } = input
  const scopeFacilityIds = input.facilityIds ?? [facilityId]
  const vendorIds = input.vendorIds ?? (vendorId ? [vendorId] : [])

  const grid = buildAccrualWindows({
    contractEffectiveDate: input.contractEffectiveDate,
    contractExpirationDate: input.contractExpirationDate,
    effectiveStart: term.effectiveStart,
    effectiveEnd: term.effectiveEnd,
    evaluationPeriod: term.evaluationPeriod,
  })
  if (!grid) {
    return noAccrualWrite()
  }
  const { start, end } = grid

  const termPrefix = `${AUTO_CARVE_OUT_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const pricingItems = await prisma.contractPricing.findMany({
    where: { contractId, carveOutPercent: { not: null } },
    select: { id: true, vendorItemNo: true, carveOutPercent: true, createdAt: true },
  })

  if (pricingItems.length === 0) {
    return { wipe, rows: [], sumEarned: 0 }
  }

  const lines = buildCarveOutLines(pricingItems)
  const config: CarveOutConfig = { type: "CARVE_OUT", lines }

  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(scopeFacilityIds),
      transactionDate: { gte: start, lte: end },
      ...carveOutBasisWhere(contractId, vendorIds),
    },
    select: {
      vendorItemNo: true,
      quantity: true,
      unitCost: true,
      extendedPrice: true,
      transactionDate: true,
      category: true,
    },
  })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const candidates: AccrualCandidate[] = grid.windows.map((w) => {
    const periodPurchases: PurchaseRecord[] = cogRecords
      .filter((r) => {
        if (!r.vendorItemNo) return false
        const t = r.transactionDate.getTime()
        return t >= w.periodStart.getTime() && t <= w.periodEnd.getTime()
      })
      .map((r) => ({
        referenceNumber: r.vendorItemNo as string,
        productCategory: r.category,
        quantity: r.quantity,
        unitPrice: Number(r.unitCost),
        extendedPrice: Number(r.extendedPrice ?? 0),
        purchaseDate: r.transactionDate,
      }))
    const totalSpend = periodPurchases.reduce((s, p) => s + p.extendedPrice, 0)
    const periodData: PeriodData = {
      purchases: periodPurchases,
      totalSpend,
      periodLabel: null,
    }
    const engineResult = calculateCarveOut(config, periodData)
    const rebateEarned = Number(engineResult.rebateEarned ?? 0)
    const lineCount = engineResult.carveOutLines?.length ?? 0
    return {
      termId: term.id,
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned,
      emit: rebateEarned > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned,
        rebateCollected: isTieIn ? rebateEarned : 0,
        payPeriodStart: w.periodStart,
        payPeriodEnd: w.periodEnd,
        collectionDate: isTieIn ? w.periodEnd : null,
        notes: `${termPrefix} · ${lineCount} carve lines · $${rebateEarned.toFixed(2)}${stubWindowNote(w)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected)
  return { wipe, rows, sumEarned }
}

export async function recomputeCarveOutAccrualForTerm(
  input: Parameters<typeof computeCarveOutAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computeCarveOutAccrualForTerm(input))
}
