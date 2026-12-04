import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  noAccrualWrite,
  persistTermAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import { calculateRebate } from "@/lib/rebates/engine"
import { expandCategoriesToCogVariants } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  accrualSpendWhere,
  excludeCarvedOutSpend,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import type {
  PeriodData,
  PurchaseRecord,
  RebateTier,
  VolumeRebateConfig,
} from "@/lib/rebates/engine/types"
import { AUTO_VOLUME_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  reconcileWithCollected,
  termAccrualWipe,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import type { VolumeRebateTermLike } from "@/lib/contracts/recompute/volume-shared"
import { termVendorIds, volumeGrowthBaseline } from "@/lib/contracts/recompute/volume-shared"
import { computeVolumeFromCogRecords } from "@/lib/contracts/recompute/volume-cog-writer"
import { computeVolumeFromPurchaseOrders } from "@/lib/contracts/recompute/volume-po-writer"
import {
  buildAccrualWindows,
  prorateThresholds,
  stubWindowNote,
} from "@/lib/contracts/recompute/accrual-windows"

export async function computeVolumeAccrualForTerm(input: {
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

  if (term.volumeType === "purchase_order") {
    return computeVolumeFromPurchaseOrders(input)
  }
  const isCptMode = term.cptCodes && term.cptCodes.length > 0
  if (!isCptMode) {
    return computeVolumeFromCogRecords(input)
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

  const cases = await prisma.case.findMany({
    where: {
      ...cogFacilityWhere(scopeFacilityIds),
      dateOfSurgery: { gte: start, lte: end },
    },
    select: {
      id: true,
      dateOfSurgery: true,
      procedures: { select: { cptCode: true } },
    },
  })
  const allowed = new Set(term.cptCodes)
  const purchases: PurchaseRecord[] = []
  for (const c of cases) {
    for (const p of c.procedures) {
      if (!allowed.has(p.cptCode)) continue
      purchases.push({
        referenceNumber: `case:${c.id}|cpt:${p.cptCode}`,
        quantity: 1,
        unitPrice: 0,
        extendedPrice: 0,
        purchaseDate: c.dateOfSurgery,
        cptCode: p.cptCode,
        caseId: c.id,
      })
    }
  }

  const tiers: RebateTier[] = term.tiers
    .map((t) => {
      const rebateValueRaw = Number(t.rebateValue ?? 0)
      const isFixedRebate = t.rebateType === "fixed_rebate"
      const rebateValueForEngine = isFixedRebate ? 0 : rebateValueRaw * 100
      const tVolMin = t.volumeMin
      const tVolMax = t.volumeMax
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
        rebateValue: rebateValueForEngine,
        fixedRebateAmount: isFixedRebate ? rebateValueRaw : null,
      }
    })
    .sort((a, b) => a.thresholdMin - b.thresholdMin)

  const hasPercentOfSpendTier = term.tiers.some(
    (t) => t.rebateType === "percent_of_spend",
  )
  const spendByDate: Array<{ transactionDate: Date; extendedPrice: number }> = []
  if (hasPercentOfSpendTier && termVendorIds(term).length > 0) {
    const isSpecificCategory =
      term.appliesTo === "specific_category" &&
      Array.isArray(term.categories) &&
      (term.categories?.length ?? 0) > 0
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
    const cogForSpend = excludeCarvedOutSpend(
      await prisma.cOGRecord.findMany({
        where: {
          ...cogFacilityWhere(scopeFacilityIds),
          ...accrualSpendWhere({ id: contractId, vendorIds: termVendorIds(term) }),
          transactionDate: { gte: start, lte: end },
          ...categoryFilter,
        },
        select: { transactionDate: true, extendedPrice: true, vendorItemNo: true },
      }),
      input.carveOutExclusion ?? null,
    )
    for (const r of cogForSpend) {
      spendByDate.push({
        transactionDate: r.transactionDate,
        extendedPrice: r.extendedPrice == null ? 0 : Number(r.extendedPrice),
      })
    }
  }

  const termPrefix = `${AUTO_VOLUME_PREFIX} term:${term.id}`
  const wipe = termAccrualWipe({ contractId, termPrefix, termId: term.id, isTieIn })

  const preservedCollected = await loadPreservedCollectedPeriods({
    contractId,
    termIds: [term.id],
    legacyNotesPrefix: termPrefix,
    legacyTermId: term.id,
    isTieIn,
  })

  const allowedCpt = new Set(term.cptCodes)
  const candidates: AccrualCandidate[] = grid.windows.map((w) => {
    const bucketPurchases = purchases.filter((p) => {
      const t = p.purchaseDate.getTime()
      return t >= w.periodStart.getTime() && t <= w.periodEnd.getTime()
    })
    const seen = new Set<string>()
    for (const p of bucketPurchases) {
      if (p.cptCode == null) continue
      if (!allowedCpt.has(p.cptCode)) continue
      const key = p.caseId
        ? `case:${p.caseId}|cpt:${p.cptCode ?? ""}`
        : `date:${p.purchaseDate.toISOString().slice(0, 10)}|cpt:${p.cptCode ?? ""}`
      seen.add(key)
    }
    const occurrences = seen.size
    const baseline = volumeGrowthBaseline(term, w.coverage)
    const volumeConfig: VolumeRebateConfig = {
      type: "VOLUME_REBATE",
      method: term.rebateMethod === "marginal" ? "MARGINAL" : "CUMULATIVE",
      boundaryRule: "EXCLUSIVE",
      tiers: prorateThresholds(tiers, w.coverage),
      cptCodes: term.cptCodes,
      baselineType: baseline > 0 ? "NEGOTIATED_FIXED" : "NONE",
      negotiatedBaseline: baseline > 0 ? baseline : null,
      growthOnly: baseline > 0,
      fixedRebatePerOccurrence: null,
    }
    const periodData: PeriodData = {
      purchases: bucketPurchases,
      totalSpend: 0,
    }
    const result = calculateRebate(volumeConfig, periodData)
    let rebateEarned = result.rebateEarned
    let bucketSpend = 0
    let percentOfSpendApplied = false
    if (hasPercentOfSpendTier && result.tierResult?.tier) {
      const achievedTierNumber = result.tierResult.tier.tierNumber
      const achievedTermTier = term.tiers.find(
        (t) => t.tierNumber === achievedTierNumber,
      )
      const isMarginal = term.rebateMethod === "marginal"
      const cumulativePercentTier =
        !isMarginal && achievedTermTier?.rebateType === "percent_of_spend"
      const shouldReplace = cumulativePercentTier || isMarginal
      if (shouldReplace) {
        for (const r of spendByDate) {
          const t = r.transactionDate.getTime()
          if (t >= w.periodStart.getTime() && t <= w.periodEnd.getTime()) {
            bucketSpend += r.extendedPrice
          }
        }
        if (isMarginal) {
          const sortedTermTiers = [...term.tiers]
            .map((t) => ({
              tierNumber: t.tierNumber,
              rebateType: t.rebateType ?? null,
              rebateValue: Number(t.rebateValue ?? 0),
              volumeMin:
                (t.volumeMin ?? Number(t.spendMin ?? 0)) * Math.min(1, w.coverage),
            }))
            .sort((a, b) => a.volumeMin - b.volumeMin)
          let percentContribution = 0
          let engineDoubleCount = 0
          for (const [i, t] of sortedTermTiers.entries()) {
            if (occurrences <= t.volumeMin) continue
            const bracketTop = sortedTermTiers[i + 1]?.volumeMin ?? Infinity
            const sliceTop = Math.min(occurrences, bracketTop)
            const slice = Math.max(0, sliceTop - t.volumeMin)
            if (slice <= 0) continue
            if (t.rebateType === "percent_of_spend") {
              const prorated = occurrences > 0 ? (slice / occurrences) * bucketSpend : 0
              percentContribution += prorated * t.rebateValue
              engineDoubleCount += slice * t.rebateValue
            }
          }
          rebateEarned = result.rebateEarned - engineDoubleCount + percentContribution
        } else {
          rebateEarned = bucketSpend * Number(achievedTermTier?.rebateValue ?? 0)
        }
        percentOfSpendApplied = true
      }
    }
    const baselineNote =
      baseline > 0 ? ` · ${Math.max(0, occurrences - baseline)} above baseline ${baseline}` : ""
    const notes = percentOfSpendApplied
      ? `${termPrefix} · ${occurrences} occurrences${baselineNote} · spend=$${bucketSpend.toFixed(2)} · $${rebateEarned.toFixed(2)}`
      : `${termPrefix} · ${occurrences} occurrences${baselineNote} · $${rebateEarned.toFixed(2)}`
    return {
      termId: term.id,
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      rebateEarned,
      emit: rebateEarned > 0 || occurrences > 0,
      row: {
        contractId,
        facilityId,
        rebateEarned,
        rebateCollected: isTieIn ? rebateEarned : 0,
        payPeriodStart: w.periodStart,
        payPeriodEnd: w.periodEnd,
        collectionDate: isTieIn ? w.periodEnd : null,
        notes: `${notes}${stubWindowNote(w)}`,
      },
    }
  })

  const { rows, sumEarned } = reconcileWithCollected(candidates, preservedCollected, input.asOf)
  return { wipe, rows, sumEarned }
}

export async function recomputeVolumeAccrualForTerm(
  input: Parameters<typeof computeVolumeAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computeVolumeAccrualForTerm(input))
}
