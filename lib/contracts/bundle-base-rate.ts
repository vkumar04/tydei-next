import {
  isPercentRebateType,
  toDisplayRebateValue,
} from "@/lib/contracts/rebate-value-normalize"

export const DEFAULT_BUNDLE_BASE_RATE = 2

export interface BaseRateTierLike {
  rebateType?: string | null
  rebateValue: number | string | { toString(): string }
}

export interface BaseRateTermLike {
  tiers: ReadonlyArray<BaseRateTierLike>
}

export interface BundleBaseRateResult {
  baseRate: number
  clamped: boolean
  rawDisplay: number | null
  rawValue: number | null
}

export function selectBundleBaseRate(
  terms: ReadonlyArray<BaseRateTermLike>,
): BundleBaseRateResult {
  const percentTopTier = terms
    .map((t) => t.tiers[0])
    .find(
      (ti): ti is BaseRateTierLike =>
        !!ti && isPercentRebateType(ti.rebateType ?? "percent_of_spend"),
    )

  if (!percentTopTier) {
    return {
      baseRate: DEFAULT_BUNDLE_BASE_RATE,
      clamped: false,
      rawDisplay: null,
      rawValue: null,
    }
  }

  const rawValue = Number(percentTopTier.rebateValue)
  const rawDisplay = toDisplayRebateValue(
    percentTopTier.rebateType ?? "percent_of_spend",
    rawValue,
  )
  const baseRate = Math.max(0, Math.min(100, rawDisplay))
  return {
    baseRate,
    clamped: rawDisplay < 0 || rawDisplay > 100,
    rawDisplay,
    rawValue,
  }
}
