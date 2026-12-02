import { sortTiersAscending } from "./shared/sort-tiers"
import { determineTier, tierBracketUpperBound } from "./shared/determine-tier"
import type {
  EngineOptions,
  MarketShareRebateConfig,
  PeriodData,
  RebateResult,
  RebateTier,
  TierResult,
} from "./types"
import { zeroResult } from "./types"
import { fixedTierPayout } from "./shared/fixed-tier"

function calculateMarginalMarketShareRebate(
  marketSharePercent: number,
  vendorCategorySpend: number,
  tiers: RebateTier[],
): {
  totalRebate: number
  brackets: Array<{
    tierNumber: number
    bracketSpend: number
    bracketRate: number
    bracketRebate: number
  }>
} {
  if (tiers.length === 0 || vendorCategorySpend <= 0 || marketSharePercent <= 0) {
    return { totalRebate: 0, brackets: [] }
  }

  const effectiveSharePercent = Math.min(100, marketSharePercent)

  const sorted = sortTiersAscending(tiers)
  const brackets: Array<{
    tierNumber: number
    bracketSpend: number
    bracketRate: number
    bracketRebate: number
  }> = []
  let totalRebate = 0

  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i]!
    const low = tier.thresholdMin
    const high = tierBracketUpperBound(sorted, i)

    if (low >= effectiveSharePercent) break

    const bracketCeiling = Math.min(high, effectiveSharePercent)
    const bracketSharePoints = Math.max(0, bracketCeiling - low)
    if (bracketSharePoints <= 0) continue

    const bracketSpend = (bracketSharePoints / 100) * vendorCategorySpend

    const bracketRebate =
      tier.fixedRebateAmount != null
        ? fixedTierPayout(tier.fixedRebateAmount, vendorCategorySpend)
        : (bracketSpend * tier.rebateValue) / 100

    totalRebate += bracketRebate
    brackets.push({
      tierNumber: tier.tierNumber,
      bracketSpend,
      bracketRate: tier.rebateValue,
      bracketRebate,
    })
  }

  return { totalRebate, brackets }
}

function computeAmountToNextTier(
  achievedTier: RebateTier,
  tiers: RebateTier[],
  marketSharePercent: number,
): number | null {
  const sorted = sortTiersAscending(tiers)
  const idx = sorted.findIndex((t) => t.tierNumber === achievedTier.tierNumber)
  if (idx < 0 || idx === sorted.length - 1) return null
  const nextTier = sorted[idx + 1]!
  return Math.max(0, nextTier.thresholdMin - marketSharePercent)
}

export function calculateMarketShareRebate(
  config: MarketShareRebateConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  if (config.tiers.length === 0) {
    const result = zeroResult("MARKET_SHARE_REBATE", periodLabel)
    result.warnings.push(
      "Market share rebate has no tiers configured; returning zero rebate",
    )
    return result
  }

  const totalCategorySpend = periodData.totalCategorySpend ?? 0
  if (totalCategorySpend <= 0) {
    const result = zeroResult("MARKET_SHARE_REBATE", periodLabel)
    result.errors.push(
      "totalCategorySpend required for market share rebate",
    )
    return result
  }

  const vendorCategorySpendRaw = periodData.vendorCategorySpend
  if (vendorCategorySpendRaw == null || vendorCategorySpendRaw <= 0) {
    const result = zeroResult("MARKET_SHARE_REBATE", periodLabel)
    result.errors.push(
      "vendorCategorySpend required for market share rebate",
    )
    return result
  }

  const vendorCategorySpend = vendorCategorySpendRaw
  const marketSharePercent =
    (vendorCategorySpend / totalCategorySpend) * 100

  if (marketSharePercent > 100) {
    warnings.push(
      `Market share calculated at ${marketSharePercent.toFixed(2)}% (>100%): vendorCategorySpend exceeds totalCategorySpend — likely data error`,
    )
  }

  const tier = determineTier(
    marketSharePercent,
    config.tiers,
    config.boundaryRule,
  )

  let rebateAmount = 0
  let bracketBreakdown: TierResult["bracketBreakdown"] | undefined

  if (config.method === "CUMULATIVE") {
    if (tier !== null) {
      if (tier.fixedRebateAmount != null) {
        rebateAmount = fixedTierPayout(tier.fixedRebateAmount, vendorCategorySpend)
      } else {
        rebateAmount = vendorCategorySpend * (tier.rebateValue / 100)
      }
    }
  } else {
    const { totalRebate, brackets } = calculateMarginalMarketShareRebate(
      marketSharePercent,
      vendorCategorySpend,
      config.tiers,
    )
    rebateAmount = totalRebate
    bracketBreakdown = brackets
  }

  let tierResult: TierResult | null = null
  if (tier !== null) {
    tierResult = {
      tier,
      thresholdReached: marketSharePercent,
      rebateAmount,
      amountToNextTier: computeAmountToNextTier(
        tier,
        config.tiers,
        marketSharePercent,
      ),
      bracketBreakdown:
        config.method === "MARGINAL" ? bracketBreakdown : undefined,
    }
  }

  return {
    type: "MARKET_SHARE_REBATE",
    rebateEarned: rebateAmount,
    priceReductionValue: 0,
    eligibleSpend: vendorCategorySpend,
    tierResult,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
