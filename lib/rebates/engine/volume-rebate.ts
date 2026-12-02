import { sortTiersAscending } from "./shared/sort-tiers"
import { calculateCumulativeRebate } from "./shared/cumulative"
import { calculateMarginalRebate } from "./shared/marginal"
import { determineTier } from "./shared/determine-tier"
import type {
  EngineOptions,
  PeriodData,
  PurchaseRecord,
  RebateResult,
  RebateTier,
  TierResult,
  VolumeRebateConfig,
} from "./types"
import { zeroResult } from "./types"

function formatDateKey(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, "0")
  const d = String(date.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function countCptOccurrences(
  purchases: PurchaseRecord[],
  cptCodes: string[],
): number {
  if (cptCodes.length === 0) return 0
  const allowed = new Set(cptCodes)
  const seen = new Set<string>()

  for (const purchase of purchases) {
    const cpt = purchase.cptCode
    if (cpt == null) continue
    if (!allowed.has(cpt)) continue

    const key =
      purchase.caseId != null && purchase.caseId !== ""
        ? `case:${purchase.caseId}|cpt:${cpt}`
        : `date:${formatDateKey(purchase.purchaseDate)}|cpt:${cpt}`

    seen.add(key)
  }

  return seen.size
}

function computeAmountToNextTier(
  achievedTier: RebateTier,
  tiers: RebateTier[],
  totalOccurrences: number,
): number | null {
  const sorted = sortTiersAscending(tiers)
  const idx = sorted.findIndex((t) => t.tierNumber === achievedTier.tierNumber)
  if (idx < 0 || idx === sorted.length - 1) return null
  const nextTier = sorted[idx + 1]!
  return Math.max(0, nextTier.thresholdMin - totalOccurrences)
}

export function calculateVolumeRebate(
  config: VolumeRebateConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  if (config.cptCodes.length === 0) {
    const result = zeroResult("VOLUME_REBATE", periodLabel)
    result.warnings.push(
      "Volume rebate has no cptCodes configured; returning zero rebate",
    )
    return result
  }

  if (
    config.tiers.length === 0 &&
    (config.fixedRebatePerOccurrence == null)
  ) {
    const result = zeroResult("VOLUME_REBATE", periodLabel)
    result.warnings.push(
      "Volume rebate has no tiers and no fixedRebatePerOccurrence configured; returning zero rebate",
    )
    return result
  }

  const totalOccurrences = countCptOccurrences(
    periodData.purchases,
    config.cptCodes,
  )

  let adjustedOccurrences = totalOccurrences
  switch (config.baselineType) {
    case "NONE":
      adjustedOccurrences = totalOccurrences
      break
    case "PRIOR_YEAR_ACTUAL": {
      const baseline = periodData.priorYearActualSpend
      if (baseline == null) {
        if (config.growthOnly === true) {
          warnings.push(
            "Growth-only volume rebate is missing baseline; falling back to full occurrence count",
          )
          adjustedOccurrences = totalOccurrences
        } else {
          warnings.push(
            "PRIOR_YEAR_ACTUAL baseline is missing; evaluating on full occurrence count",
          )
          adjustedOccurrences = totalOccurrences
        }
      } else {
        adjustedOccurrences = Math.max(0, totalOccurrences - baseline)
      }
      break
    }
    case "NEGOTIATED_FIXED": {
      const baseline = config.negotiatedBaseline
      if (baseline == null) {
        if (config.growthOnly === true) {
          warnings.push(
            "Growth-only volume rebate is missing baseline; falling back to full occurrence count",
          )
          adjustedOccurrences = totalOccurrences
        } else {
          warnings.push(
            "NEGOTIATED_FIXED baseline is missing; evaluating on full occurrence count",
          )
          adjustedOccurrences = totalOccurrences
        }
      } else {
        adjustedOccurrences = Math.max(0, totalOccurrences - baseline)
      }
      break
    }
    default: {
      const _never: never = config.baselineType
      void _never
      break
    }
  }

  if (config.fixedRebatePerOccurrence != null) {
    const rate = config.fixedRebatePerOccurrence
    const rebateAmount = adjustedOccurrences * rate

    const syntheticTier: RebateTier = {
      tierNumber: 0,
      tierName: "FIXED_PER_OCCURRENCE",
      thresholdMin: 0,
      thresholdMax: null,
      rebateValue: rate,
    }

    const tierResult: TierResult = {
      tier: syntheticTier,
      thresholdReached: adjustedOccurrences,
      rebateAmount,
      amountToNextTier: null,
    }

    return {
      type: "VOLUME_REBATE",
      rebateEarned: rebateAmount,
      priceReductionValue: 0,
      eligibleSpend: 0,
      tierResult,
      trueUpAdjustment: 0,
      warnings,
      errors: [],
      periodLabel,
    }
  }

  let rebateAmount = 0
  let tier: RebateTier | null = null
  let bracketBreakdown: TierResult["bracketBreakdown"] | undefined

  if (config.method === "CUMULATIVE") {
    const { rebate, tier: achieved } = calculateCumulativeRebate(
      adjustedOccurrences,
      config.tiers,
      config.boundaryRule,
    )
    rebateAmount = rebate
    tier = achieved
  } else {
    const { totalRebate, brackets } = calculateMarginalRebate(
      adjustedOccurrences,
      config.tiers,
      config.boundaryRule,
    )
    rebateAmount = totalRebate
    tier = determineTier(adjustedOccurrences, config.tiers, config.boundaryRule)
    bracketBreakdown = brackets
  }

  let tierResult: TierResult | null = null
  if (tier !== null) {
    tierResult = {
      tier,
      thresholdReached: adjustedOccurrences,
      rebateAmount,
      amountToNextTier: computeAmountToNextTier(
        tier,
        config.tiers,
        totalOccurrences,
      ),
      bracketBreakdown:
        config.method === "MARGINAL" ? bracketBreakdown : undefined,
    }
  }

  return {
    type: "VOLUME_REBATE",
    rebateEarned: rebateAmount,
    priceReductionValue: 0,
    eligibleSpend: 0,
    tierResult,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
