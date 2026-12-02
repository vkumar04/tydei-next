
import {
  calculateCumulative,
  calculateMarginal,
  type RebateMethodName,
  type TierLike,
} from "@/lib/rebates/calculate"
import { fixedTierPayout, fixedTierProjectionBasis } from "@/lib/rebates/engine/shared/fixed-tier"

export interface RebateUtilizationResult {
  actualRebate: number
  maxPossibleRebate: number
  utilizationPct: number
  missedRebate: number
  additionalSpendForMaxTier: number
}

export function calculateRebateUtilization(
  actualSpend: number,
  tiers: TierLike[],
  method: RebateMethodName = "cumulative",
): RebateUtilizationResult {
  const sorted = [...tiers].sort(
    (a, b) => Number(a.spendMin) - Number(b.spendMin),
  )
  const maxTier = sorted[sorted.length - 1]
  if (!maxTier) {
    return {
      actualRebate: 0,
      maxPossibleRebate: 0,
      utilizationPct: 0,
      missedRebate: 0,
      additionalSpendForMaxTier: 0,
    }
  }
  const maxPossibleRebate =
    maxTier.fixedRebateAmount != null
      ? fixedTierPayout(
          Number(maxTier.fixedRebateAmount),
          fixedTierProjectionBasis(actualSpend, Number(maxTier.spendMin)),
        )
      : actualSpend * (Number(maxTier.rebateValue) / 100)
  const actual =
    method === "marginal"
      ? calculateMarginal(actualSpend, tiers)
      : calculateCumulative(actualSpend, tiers)
  return {
    actualRebate: actual.rebateEarned,
    maxPossibleRebate,
    utilizationPct:
      maxPossibleRebate > 0
        ? (actual.rebateEarned / maxPossibleRebate) * 100
        : 0,
    missedRebate: maxPossibleRebate - actual.rebateEarned,
    additionalSpendForMaxTier: Math.max(
      0,
      Number(maxTier.spendMin) - actualSpend,
    ),
  }
}

export interface ConcentrationResult {
  hhi: number
  level: "low" | "moderate" | "high"
  topVendorSharePct: number
  top3SharePct: number
}

export function calculateSpendConcentration(
  vendorSpends: Array<{ vendorId: string; spend: number }>,
): ConcentrationResult {
  const total = vendorSpends.reduce((s, v) => s + v.spend, 0)
  if (total <= 0) {
    return { hhi: 0, level: "low", topVendorSharePct: 0, top3SharePct: 0 }
  }
  const shares = vendorSpends
    .map((v) => (v.spend / total) * 100)
    .sort((a, b) => b - a)
  const hhi = shares.reduce((s, v) => s + v * v, 0)
  const level: ConcentrationResult["level"] =
    hhi < 1500 ? "low" : hhi < 2500 ? "moderate" : "high"
  return {
    hhi,
    level,
    topVendorSharePct: shares[0] ?? 0,
    top3SharePct: shares.slice(0, 3).reduce((s, v) => s + v, 0),
  }
}
