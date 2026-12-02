import { determineTier } from "./shared/determine-tier"
import { computePriceReductionLines } from "./shared/price-reduction-lines"
import type {
  EngineOptions,
  MarketSharePriceReductionConfig,
  PeriodData,
  PriceReductionLineResult,
  PurchaseRecord,
  RebateResult,
  TierResult,
} from "./types"
import { zeroResult } from "./types"

function filterByMarketShareCategory(
  config: MarketSharePriceReductionConfig,
  purchases: PurchaseRecord[],
): PurchaseRecord[] {
  if (config.marketShareCategory == null) return purchases
  const target = config.marketShareCategory
  return purchases.filter((p) => p.productCategory === target)
}

export function calculateMarketSharePriceReduction(
  config: MarketSharePriceReductionConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  if (config.tiers.length === 0) {
    const result = zeroResult("MARKET_SHARE_PRICE_REDUCTION", periodLabel)
    result.warnings.push(
      "Market share price reduction has no tiers configured; returning zero reduction",
    )
    return result
  }

  const totalCategorySpend = periodData.totalCategorySpend ?? 0
  if (totalCategorySpend <= 0) {
    const result = zeroResult("MARKET_SHARE_PRICE_REDUCTION", periodLabel)
    result.errors.push(
      "totalCategorySpend required for market share calculations",
    )
    return result
  }

  const vendorCategorySpend = periodData.vendorCategorySpend ?? 0
  const marketSharePercent =
    (Math.max(0, vendorCategorySpend) / totalCategorySpend) * 100

  const tier = determineTier(
    marketSharePercent,
    config.tiers,
    config.boundaryRule,
  )

  const relevantPurchases = filterByMarketShareCategory(
    config,
    periodData.purchases,
  )

  let priceReductionLines: PriceReductionLineResult[] = []
  let priceReductionValue = 0
  let tierResult: TierResult | null = null

  if (tier !== null) {
    if (config.trigger === "FORWARD_ONLY") {
      warnings.push(
        "FORWARD_ONLY trigger: caller must pre-filter purchases by threshold-crossing date. Engine applies reduction to all supplied purchases.",
      )
    }

    priceReductionLines = computePriceReductionLines(relevantPurchases, tier)
    priceReductionValue = priceReductionLines.reduce(
      (acc, line) => acc + line.totalLineReduction,
      0,
    )

    if (tier.reducedPrice == null && tier.priceReductionPercent == null) {
      warnings.push(
        "Tier is missing both reducedPrice and priceReductionPercent — no reduction applied",
      )
    }

    tierResult = {
      tier,
      thresholdReached: marketSharePercent,
      rebateAmount: priceReductionValue,
      amountToNextTier: null,
    }
  }

  return {
    type: "MARKET_SHARE_PRICE_REDUCTION",
    rebateEarned: 0,
    priceReductionValue,
    eligibleSpend: Math.max(0, vendorCategorySpend),
    tierResult,
    priceReductionLines,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
