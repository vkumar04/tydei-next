import { determineTier } from "./shared/determine-tier"
import { computePriceReductionLines } from "./shared/price-reduction-lines"
import type {
  EngineOptions,
  PeriodData,
  PriceReductionLineResult,
  PurchaseRecord,
  RebateResult,
  TierPriceReductionConfig,
  TierResult,
} from "./types"
import { zeroResult } from "./types"

function filterPurchasesByBasis(
  config: TierPriceReductionConfig,
  periodData: PeriodData,
): PurchaseRecord[] {
  switch (config.spendBasis) {
    case "ALL_SPEND":
      return periodData.purchases
    case "REFERENCE_NUMBER": {
      const refs = new Set(config.referenceNumbers ?? [])
      return periodData.purchases.filter((p) => refs.has(p.referenceNumber))
    }
    case "PRODUCT_CATEGORY": {
      const target = config.productCategory ?? null
      if (target === null) return []
      return periodData.purchases.filter((p) => p.productCategory === target)
    }
    case "MULTI_CATEGORY": {
      const cats = new Set(config.categories ?? [])
      return periodData.purchases.filter(
        (p) =>
          p.productCategory !== null &&
          p.productCategory !== undefined &&
          cats.has(p.productCategory),
      )
    }
    default: {
      const _never: never = config.spendBasis
      void _never
      return []
    }
  }
}

function sumExtendedPrice(purchases: PurchaseRecord[]): number {
  return purchases.reduce((acc, p) => acc + p.extendedPrice, 0)
}

export function calculateTierPriceReduction(
  config: TierPriceReductionConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  if (config.tiers.length === 0) {
    const result = zeroResult("TIER_PRICE_REDUCTION", periodLabel)
    result.warnings.push(
      "Tier price reduction has no tiers configured; returning zero reduction",
    )
    return result
  }

  const filteredPurchases = filterPurchasesByBasis(config, periodData)
  const eligibleSpend = Math.max(0, sumExtendedPrice(filteredPurchases))

  const tier = determineTier(eligibleSpend, config.tiers, config.boundaryRule)

  let priceReductionLines: PriceReductionLineResult[] = []
  let priceReductionValue = 0
  let tierResult: TierResult | null = null

  if (tier !== null) {
    if (config.trigger === "FORWARD_ONLY") {
      warnings.push(
        "FORWARD_ONLY trigger: caller must pre-filter purchases by threshold-crossing date. Engine applies reduction to all supplied purchases.",
      )
    }

    priceReductionLines = computePriceReductionLines(filteredPurchases, tier)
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
      thresholdReached: eligibleSpend,
      rebateAmount: priceReductionValue,
      amountToNextTier: null,
    }
  }

  return {
    type: "TIER_PRICE_REDUCTION",
    rebateEarned: 0,
    priceReductionValue,
    eligibleSpend,
    tierResult,
    priceReductionLines,
    trueUpAdjustment: 0,
    warnings,
    errors: [],
    periodLabel,
  }
}
