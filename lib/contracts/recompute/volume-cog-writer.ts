import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import { expandCategoriesToCogVariants } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  accrualSpendWhere,
  isCarvedOutSpendRow,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { AUTO_VOLUME_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import type { VolumeRebateTermLike } from "@/lib/contracts/recompute/volume-shared"
import { termVendorIds, volumeGrowthBaseline } from "@/lib/contracts/recompute/volume-shared"
import {
  computeVolumeTierRebate,
  normalizeVolumeTiers,
} from "@/lib/contracts/recompute/volume-tier-math"
import {
  buildAccrualWindows,
  prorateThresholds,
  stubWindowNote,
} from "@/lib/contracts/recompute/accrual-windows"

export async function computeVolumeFromCogRecords(input: {
  contractId: string
  facilityId: string
  facilityIds?: readonly string[]
  contractEffectiveDate: Date
  contractExpirationDate: Date
  asOf?: Date
  isTieIn?: boolean
  term: VolumeRebateTermLike
  carveOutExclusion?: CarveOutSpendExclusion | null
}): Promise<AccrualWrite> {
  const { contractId, facilityId, term, isTieIn } = input
  const scopeFacilityIds = input.facilityIds ?? [facilityId]
  if (termVendorIds(term).length === 0) {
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

  const isSpecificCategory =
    term.appliesTo === "specific_category" &&
    Array.isArray(term.categories) &&
    term.categories.length > 0
  const categoryFilter = isSpecificCategory
    ? {
        category: {
          in: expandCategoriesToCogVariants(
            Array.from(new Set(term.categories ?? [])),
            await facilityCogCategoryUniverse(scopeFacilityIds),
          ),
        },
      }
    : {}

  const cogRecords = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(scopeFacilityIds),
      ...accrualSpendWhere({ id: contractId, vendorIds: termVendorIds(term) }),
      transactionDate: { gte: start, lte: end },
      ...categoryFilter,
    },
    select: {
      transactionDate: true,
      quantity: true,
      extendedPrice: true,
      vendorItemNo: true,
    },
  })
  const exclusion = input.carveOutExclusion ?? null

  const sortedTiers = normalizeVolumeTiers(term.tiers)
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
    let quantity = 0
    let spendSum = 0
    const paid = { count: 0, spend: 0 }
    for (const r of cogRecords) {
      const t = r.transactionDate.getTime()
      if (t < w.periodStart.getTime() || t > w.periodEnd.getTime()) continue
      const units = r.quantity ?? 0
      const dollars = r.extendedPrice == null ? 0 : Number(r.extendedPrice)
      quantity += units
      spendSum += dollars
      if (isCarvedOutSpendRow(r, exclusion)) continue
      paid.count += units
      paid.spend += dollars
    }
    const { rebateEarned } = computeVolumeTierRebate(
      prorateThresholds(sortedTiers, w.coverage),
      quantity,
      spendSum,
      term.rebateMethod,
      paid,
      volumeGrowthBaseline(term, w.coverage),
    )
    const carvedUnits = quantity - paid.count
    return {
      termId: term.id,
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned,
      emit: rebateEarned > 0 || quantity > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned,
        rebateCollected: isTieIn ? rebateEarned : 0,
        payPeriodStart: w.periodStart,
        payPeriodEnd: w.periodEnd,
        collectionDate: isTieIn ? w.periodEnd : null,
        notes: `${termPrefix} · ${quantity} units${carvedUnits > 0 ? ` (${carvedUnits} carved, unpaid)` : ""} · $${rebateEarned.toFixed(2)}${stubWindowNote(w)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}
