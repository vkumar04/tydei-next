import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  persistTermAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import type { RebateTier } from "@/lib/rebates/engine/types"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"
import { AUTO_PO_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import {
  buildAccrualWindows,
  prorateThresholds,
  stubWindowNote,
} from "@/lib/contracts/recompute/accrual-windows"

interface PoRebateTermLike {
  id: string
  rebateMethod: string | null
  evaluationPeriod: string | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: unknown
    spendMax: unknown
    rebateValue: unknown
  }>
}

function computePoRebate(
  count: number,
  tiers: RebateTier[],
  method: "cumulative" | "marginal",
): number {
  if (count <= 0 || tiers.length === 0) return 0
  if (method === "marginal") {
    let total = 0
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i]
      if (count <= t.thresholdMin) break
      const next = tiers[i + 1]
      const upper = next ? next.thresholdMin : Infinity
      const inThisTier = Math.max(0, Math.min(count, upper) - t.thresholdMin)
      total += inThisTier * t.rebateValue
    }
    return total
  }
  const achieved = determineTier(count, tiers, "EXCLUSIVE")
  if (!achieved) return 0
  return count * achieved.rebateValue
}

export async function computePoAccrualForTerm(input: {
  contractId: string
  vendorId: string
  vendorIds?: string[]
  facilityId: string
  facilityIds?: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  asOf?: Date
  isTieIn?: boolean
  term: PoRebateTermLike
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

  const purchaseOrders = await prisma.purchaseOrder.findMany({
    where: {
      vendorId: { in: vendorIds },
      ...cogFacilityWhere(scopeFacilityIds),
      orderDate: { gte: start, lte: end },
      status: { in: ["pending", "approved", "sent", "completed"] },
    },
    select: { id: true, orderDate: true },
  })

  const tiers: RebateTier[] = term.tiers
    .map((t) => ({
      tierNumber: t.tierNumber,
      tierName: t.tierName,
      thresholdMin: Number(t.spendMin ?? 0),
      thresholdMax:
        t.spendMax === null || t.spendMax === undefined
          ? null
          : Number(t.spendMax),
      rebateValue: Number(t.rebateValue ?? 0),
    }))
    .sort((a, b) => a.thresholdMin - b.thresholdMin)
  const method: "cumulative" | "marginal" =
    term.rebateMethod === "marginal" ? "marginal" : "cumulative"

  const termPrefix = `${AUTO_PO_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const candidates: AccrualCandidate[] = grid.windows.map((w) => {
    const count = purchaseOrders.filter((p) => {
      const t = p.orderDate.getTime()
      return t >= w.periodStart.getTime() && t <= w.periodEnd.getTime()
    }).length
    const rebateEarned = computePoRebate(
      count,
      prorateThresholds(tiers, w.coverage),
      method,
    )
    return {
      termId: term.id,
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned,
      emit: rebateEarned > 0 || count > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned,
        rebateCollected: isTieIn ? rebateEarned : 0,
        payPeriodStart: w.periodStart,
        payPeriodEnd: w.periodEnd,
        collectionDate: isTieIn ? w.periodEnd : null,
        notes: `${termPrefix} · ${count} POs · $${rebateEarned.toFixed(2)}${stubWindowNote(w)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}

export async function recomputePoAccrualForTerm(
  input: Parameters<typeof computePoAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computePoAccrualForTerm(input))
}
