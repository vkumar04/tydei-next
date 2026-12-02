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
  SpendRebateConfig,
  TierResult,
} from "./types"
import { zeroResult } from "./types"

function computeEligibleSpend(
  config: SpendRebateConfig,
  periodData: PeriodData,
): number {
  switch (config.spendBasis) {
    case "ALL_SPEND":
      return periodData.totalSpend
    case "REFERENCE_NUMBER": {
      const refs = new Set(config.referenceNumbers ?? [])
      return sumExtendedPrice(
        periodData.purchases.filter((p) => refs.has(p.referenceNumber)),
      )
    }
    case "PRODUCT_CATEGORY": {
      const target = config.productCategory ?? null
      if (target === null) return 0
      return sumExtendedPrice(
        periodData.purchases.filter((p) => p.productCategory === target),
      )
    }
    case "MULTI_CATEGORY": {
      const cats = new Set(config.categories ?? [])
      return sumExtendedPrice(
        periodData.purchases.filter(
          (p) => p.productCategory !== null &&
                 p.productCategory !== undefined &&
                 cats.has(p.productCategory),
        ),
      )
    }
    default: {
      const _never: never = config.spendBasis
      void _never
      return 0
    }
  }
}

function sumExtendedPrice(purchases: PurchaseRecord[]): number {
  return purchases.reduce((acc, p) => acc + p.extendedPrice, 0)
}

function computeAmountToNextTier(
  achievedTier: RebateTier,
  tiers: RebateTier[],
  totalSpend: number,
): number | null {
  const sorted = sortTiersAscending(tiers)
  const idx = sorted.findIndex((t) => t.tierNumber === achievedTier.tierNumber)
  if (idx < 0 || idx === sorted.length - 1) return null
  const nextTier = sorted[idx + 1]!
  return Math.max(0, nextTier.thresholdMin - totalSpend)
}

export function calculateSpendRebate(
  config: SpendRebateConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  if (config.tiers.length === 0) {
    const result = zeroResult("SPEND_REBATE", periodLabel)
    result.warnings.push(
      "Spend rebate has no tiers configured; returning zero rebate",
    )
    return result
  }

  const eligibleSpendRaw = computeEligibleSpend(config, periodData)
  const eligibleSpend = Math.max(0, eligibleSpendRaw)

  let adjustedSpend = eligibleSpend
  switch (config.baselineType) {
    case "NONE":
      adjustedSpend = eligibleSpend
      break
    case "PRIOR_YEAR_ACTUAL": {
      const baseline = periodData.priorYearActualSpend
      if (baseline == null) {
        if (config.growthOnly === true) {
          warnings.push(
            "Growth-only spend rebate is missing baseline; falling back to full eligible spend",
          )
          adjustedSpend = eligibleSpend
        } else {
          warnings.push(
            "PRIOR_YEAR_ACTUAL baseline is missing; evaluating on full eligible spend",
          )
          adjustedSpend = eligibleSpend
        }
      } else {
        adjustedSpend = Math.max(0, eligibleSpend - baseline)
      }
      break
    }
    case "NEGOTIATED_FIXED": {
      const baseline = config.negotiatedBaseline
      if (baseline == null) {
        if (config.growthOnly === true) {
          warnings.push(
            "Growth-only spend rebate is missing baseline; falling back to full eligible spend",
          )
          adjustedSpend = eligibleSpend
        } else {
          warnings.push(
            "NEGOTIATED_FIXED baseline is missing; evaluating on full eligible spend",
          )
          adjustedSpend = eligibleSpend
        }
      } else {
        adjustedSpend = Math.max(0, eligibleSpend - baseline)
      }
      break
    }
    default: {
      const _never: never = config.baselineType
      void _never
      break
    }
  }

  let rebateAmount = 0
  let tier: RebateTier | null = null
  let bracketBreakdown: TierResult["bracketBreakdown"] | undefined

  if (config.method === "CUMULATIVE") {
    const { rebate, tier: achieved } = calculateCumulativeRebate(
      adjustedSpend,
      config.tiers,
      config.boundaryRule,
    )
    rebateAmount = rebate
    tier = achieved
  } else {
    const { totalRebate, brackets } = calculateMarginalRebate(
      adjustedSpend,
      config.tiers,
      config.boundaryRule,
    )
    rebateAmount = totalRebate
    tier = determineTier(adjustedSpend, config.tiers, config.boundaryRule)
    bracketBreakdown = brackets
  }

  let tierResult: TierResult | null = null
  if (tier !== null) {
    tierResult = {
      tier,
      thresholdReached: adjustedSpend,
      rebateAmount,
      amountToNextTier: computeAmountToNextTier(
        tier,
        config.tiers,
        periodData.totalSpend,
      ),
      bracketBreakdown:
        config.method === "MARGINAL" ? bracketBreakdown : undefined,
    }
  }

  return {
    type: "SPEND_REBATE",
    rebateEarned: rebateAmount,
    priceReductionValue: 0,
    eligibleSpend,
    tierResult,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
