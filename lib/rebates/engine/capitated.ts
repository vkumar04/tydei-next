import { calculateSpendRebate } from "./spend-rebate"
import { calculateTierPriceReduction } from "./tier-price-reduction"
import type {
  CapitatedConfig,
  EngineOptions,
  PeriodData,
  PurchaseRecord,
  RebateResult,
  SpendRebateConfig,
  TierPriceReductionConfig,
} from "./types"

function normalizeEmbeddedSpendConfig(
  embedded: SpendRebateConfig,
): SpendRebateConfig {
  return {
    ...embedded,
    spendBasis: "ALL_SPEND",
    referenceNumbers: undefined,
    categories: undefined,
    productCategory: null,
  }
}

function normalizeEmbeddedPriceReductionConfig(
  embedded: TierPriceReductionConfig,
): TierPriceReductionConfig {
  return {
    ...embedded,
    spendBasis: "ALL_SPEND",
    referenceNumbers: undefined,
    categories: undefined,
    productCategory: null,
  }
}

function buildSubPeriodData(
  filtered: PurchaseRecord[],
  eligibleSpend: number,
  periodData: PeriodData,
): PeriodData {
  return {
    purchases: filtered,
    totalSpend: eligibleSpend,
    totalCategorySpend: periodData.totalCategorySpend ?? null,
    vendorCategorySpend: periodData.vendorCategorySpend ?? null,
    priorAccruals: periodData.priorAccruals ?? null,
    priorYearActualSpend: periodData.priorYearActualSpend ?? null,
    periodLabel: periodData.periodLabel ?? null,
  }
}

export function calculateCapitated(
  config: CapitatedConfig,
  periodData: PeriodData,
  options?: EngineOptions,
): RebateResult {
  const periodLabel = options?.periodLabel ?? periodData.periodLabel ?? null
  const warnings: string[] = []

  const groupedRefs = new Set(config.groupedReferenceNumbers)
  const filtered: PurchaseRecord[] = periodData.purchases.filter((p) =>
    groupedRefs.has(p.referenceNumber),
  )

  const groupSpend = filtered.reduce((acc, p) => acc + p.extendedPrice, 0)
  const eligibleSpend = Math.min(groupSpend, config.periodCap)
  const capExceededBy = Math.max(0, groupSpend - config.periodCap)

  if (capExceededBy > 0) {
    warnings.push(
      `Group spend $${groupSpend} exceeded period cap $${config.periodCap} by $${capExceededBy}`,
    )
  }

  if (config.embeddedRebate == null) {
    return {
      type: "CAPITATED",
      rebateEarned: 0,
      priceReductionValue: 0,
      eligibleSpend,
      tierResult: null,
      trueUpAdjustment: 0,
      warnings,
      errors: [],
      periodLabel,
    }
  }

  const subPeriodData = buildSubPeriodData(filtered, eligibleSpend, periodData)
  const embedded = config.embeddedRebate

  if (embedded.type === "SPEND_REBATE") {
    const subConfig = normalizeEmbeddedSpendConfig(embedded)
    const subResult = calculateSpendRebate(subConfig, subPeriodData, options)

    for (const w of subResult.warnings) {
      warnings.push(`Embedded: ${w}`)
    }

    return {
      type: "CAPITATED",
      rebateEarned: subResult.rebateEarned,
      priceReductionValue: subResult.priceReductionValue,
      eligibleSpend,
      tierResult: subResult.tierResult ?? null,
      trueUpAdjustment: 0,
      warnings,
      errors: subResult.errors,
      periodLabel,
    }
  }

  if (embedded.type === "TIER_PRICE_REDUCTION") {
    const subConfig = normalizeEmbeddedPriceReductionConfig(embedded)
    const subResult = calculateTierPriceReduction(subConfig, subPeriodData, options)

    for (const w of subResult.warnings) {
      warnings.push(`Embedded: ${w}`)
    }

    const result: RebateResult = {
      type: "CAPITATED",
      rebateEarned: subResult.rebateEarned,
      priceReductionValue: subResult.priceReductionValue,
      eligibleSpend,
      tierResult: subResult.tierResult ?? null,
      trueUpAdjustment: 0,
      warnings,
      errors: subResult.errors,
      periodLabel,
    }
    if (subResult.priceReductionLines !== undefined) {
      result.priceReductionLines = subResult.priceReductionLines
    }
    return result
  }

  const _never: never = embedded
  void _never
  return {
    type: "CAPITATED",
    rebateEarned: 0,
    priceReductionValue: 0,
    eligibleSpend,
    tierResult: null,
    trueUpAdjustment: 0,
    warnings,
    errors: ["Unknown embedded rebate type"],
    periodLabel,
  }
}
