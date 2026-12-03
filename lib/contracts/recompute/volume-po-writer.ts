import { volumeGrowthBaseline } from "@/lib/contracts/recompute/volume-shared"
import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import { AUTO_VOLUME_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import type { VolumeRebateTermLike } from "@/lib/contracts/recompute/volume-shared"
import { termVendorIds } from "@/lib/contracts/recompute/volume-shared"
import { resolveTier } from "@/lib/rebates/engine/shared/determine-tier"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"
import { computeMarginalVolumeRebate } from "@/lib/contracts/recompute/volume-tier-math"
import {
  buildAccrualWindows,
  prorateThresholds,
  stubWindowNote,
} from "@/lib/contracts/recompute/accrual-windows"

type SortedTier = {
  tierNumber: number
  tierName: string | null
  thresholdMin: number
  thresholdMax: number | null
  rebateValue: number
  rebateType: string | null
}

function poRebateFor(
  tiers: SortedTier[],
  poCount: number,
  spendSum: number,
  rebateMethod: string | null,
): number {
  const achieved: SortedTier | null = resolveTier(poCount, tiers, "EXCLUSIVE")
  if (!achieved) return 0
  if (rebateMethod === "marginal") {
    return computeMarginalVolumeRebate(tiers, poCount, spendSum)
  }
  switch (achieved.rebateType) {
    case "percent_of_spend":
      return spendSum * achieved.rebateValue
    case "fixed_rebate":
      return fixedTierPayout(achieved.rebateValue, poCount)
    default:
      return poCount * achieved.rebateValue
  }
}

export async function computeVolumeFromPurchaseOrders(input: {
  contractId: string
  facilityId: string
  facilityIds?: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  asOf?: Date
  isTieIn?: boolean
  term: VolumeRebateTermLike
}): Promise<AccrualWrite> {
  const { contractId, facilityId, term, isTieIn } = input
  const scopeFacilityIds = input.facilityIds ?? [facilityId]
  const vendorIds = termVendorIds(term)
  if (vendorIds.length === 0) {
    return noAccrualWrite()
  }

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

  const pos = await prisma.purchaseOrder.findMany({
    where: {
      ...cogFacilityWhere(scopeFacilityIds),
      vendorId: { in: vendorIds },
      orderDate: { gte: start, lte: end },
    },
    select: {
      id: true,
      orderDate: true,
      totalAmount: true,
    },
  })

  const sortedTiers: SortedTier[] = term.tiers
    .map((t) => {
      const tVolMin = (t as unknown as { volumeMin?: number | null }).volumeMin
      const tVolMax = (t as unknown as { volumeMax?: number | null }).volumeMax
      const thresholdMin =
        tVolMin != null && Number.isFinite(Number(tVolMin))
          ? Number(tVolMin)
          : Number(t.spendMin ?? 0)
      const thresholdMax =
        tVolMax != null && Number.isFinite(Number(tVolMax))
          ? Number(tVolMax)
          : t.spendMax === null || t.spendMax === undefined
            ? null
            : Number(t.spendMax)
      return {
        tierNumber: t.tierNumber,
        tierName: t.tierName,
        thresholdMin,
        thresholdMax,
        rebateValue: Number(t.rebateValue ?? 0),
        rebateType: t.rebateType ?? null,
      }
    })
    .sort((a, b) => a.thresholdMin - b.thresholdMin)

  const termPrefix = `${AUTO_VOLUME_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const candidates: AccrualCandidate[] = grid.windows.map((w) => {
    let poCount = 0
    let spendSum = 0
    for (const po of pos) {
      if (!po.orderDate) continue
      const t = po.orderDate.getTime()
      if (t < w.periodStart.getTime() || t > w.periodEnd.getTime()) continue
      poCount += 1
      spendSum += Number(po.totalAmount ?? 0)
    }
    const rebateEarned =
      poCount > 0
        ? poRebateFor(
            prorateThresholds(sortedTiers, w.coverage),
            Math.max(0, poCount - volumeGrowthBaseline(term, w.coverage)),
            spendSum,
            term.rebateMethod,
          )
        : 0
    return {
      termId: term.id,
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned,
      emit: poCount > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned,
        rebateCollected: isTieIn ? rebateEarned : 0,
        payPeriodStart: w.periodStart,
        payPeriodEnd: w.periodEnd,
        collectionDate: isTieIn ? w.periodEnd : null,
        notes: `${termPrefix} · ${poCount} POs · $${rebateEarned.toFixed(2)}${stubWindowNote(w)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}
