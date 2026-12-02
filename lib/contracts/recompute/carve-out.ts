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
  asOf?: Date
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
    asOf: input.asOf,
  })
  if (!grid) {
    return noAccrualWrite()
  }
  const { start, end } = grid

  const termPrefix = `${AUTO_CARVE_OUT_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const config = await loadCarveOutConfig(contractId)
  if (!config) {
    return { wipe, rows: [], sumEarned: 0 }
  }

  const cogRecords = await loadCarveOutCogRows({
    contractId,
    vendorIds,
    facilityIds: scopeFacilityIds,
    from: start,
    to: end,
  })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const candidates: AccrualCandidate[] = grid.windows.map((w) => {
    const { rebateEarned, lineCount } = carveOutRebateForWindow(
      config,
      cogRecords,
      w.periodStart,
      w.periodEnd,
    )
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

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}

export async function recomputeCarveOutAccrualForTerm(
  input: Parameters<typeof computeCarveOutAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computeCarveOutAccrualForTerm(input))
}

type CarveOutCogRow = {
  vendorItemNo: string | null
  quantity: number
  unitCost: { toString(): string } | number
  extendedPrice: { toString(): string } | number | null
  transactionDate: Date
  category: string | null
}

async function loadCarveOutConfig(contractId: string): Promise<CarveOutConfig | null> {
  const pricingItems = await prisma.contractPricing.findMany({
    where: { contractId, carveOutPercent: { not: null } },
    select: { id: true, vendorItemNo: true, carveOutPercent: true, createdAt: true },
  })
  if (pricingItems.length === 0) return null
  return { type: "CARVE_OUT", lines: buildCarveOutLines(pricingItems) }
}

async function loadCarveOutCogRows(input: {
  contractId: string
  vendorIds: readonly string[]
  facilityIds: readonly string[]
  from: Date
  to: Date
}): Promise<CarveOutCogRow[]> {
  return prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(input.facilityIds),
      transactionDate: { gte: input.from, lte: input.to },
      ...carveOutBasisWhere(input.contractId, input.vendorIds),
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
}

function carveOutRebateForWindow(
  config: CarveOutConfig,
  cogRecords: readonly CarveOutCogRow[],
  from: Date,
  to: Date,
): { rebateEarned: number; lineCount: number } {
  const purchases: PurchaseRecord[] = cogRecords
    .filter((r) => {
      if (!r.vendorItemNo) return false
      const t = r.transactionDate.getTime()
      return t >= from.getTime() && t <= to.getTime()
    })
    .map((r) => ({
      referenceNumber: r.vendorItemNo as string,
      productCategory: r.category,
      quantity: r.quantity,
      unitPrice: Number(r.unitCost),
      extendedPrice: Number(r.extendedPrice ?? 0),
      purchaseDate: r.transactionDate,
    }))
  const periodData: PeriodData = {
    purchases,
    totalSpend: purchases.reduce((sum, p) => sum + p.extendedPrice, 0),
    periodLabel: null,
  }
  const engineResult = calculateCarveOut(config, periodData)
  return {
    rebateEarned: Number(engineResult.rebateEarned ?? 0),
    lineCount: engineResult.carveOutLines?.length ?? 0,
  }
}

export interface CarveOutOpenPeriodProjection {
  termId: string
  periodStart: Date
  periodEnd: Date
  amount: number
}

export async function computeCarveOutOpenPeriodProjection(input: {
  contractId: string
  vendorIds: readonly string[]
  facilityIds: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  term: CarveOutTermLike
  asOf?: Date
}): Promise<CarveOutOpenPeriodProjection | null> {
  const grid = buildAccrualWindows({
    contractEffectiveDate: input.contractEffectiveDate,
    contractExpirationDate: input.contractExpirationDate,
    effectiveStart: input.term.effectiveStart,
    effectiveEnd: input.term.effectiveEnd,
    evaluationPeriod: input.term.evaluationPeriod,
    asOf: input.asOf,
  })
  if (!grid?.openTail || grid.closed) return null
  const config = await loadCarveOutConfig(input.contractId)
  if (!config) return null
  const from = new Date(Math.max(grid.openTail.periodStart.getTime(), grid.start.getTime()))
  const cogRecords = await loadCarveOutCogRows({
    contractId: input.contractId,
    vendorIds: input.vendorIds,
    facilityIds: input.facilityIds,
    from,
    to: grid.end,
  })
  const { rebateEarned } = carveOutRebateForWindow(config, cogRecords, from, grid.end)
  if (!(rebateEarned > 0)) return null
  return {
    termId: input.term.id,
    periodStart: grid.openTail.periodStart,
    periodEnd: grid.openTail.periodEnd,
    amount: rebateEarned,
  }
}
