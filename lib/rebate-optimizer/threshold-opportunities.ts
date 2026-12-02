import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import { fixedTierPayout } from "@/lib/rebates/engine/shared/fixed-tier"
import { evaluationWidthMonths } from "@/lib/contracts/recompute/accrual-windows"
import { thresholdTierPayout } from "@/lib/contracts/threshold-tier-payout"

export type ThresholdMetricKey = "complianceRate" | "currentMarketShare"

export interface ThresholdOpportunity {
  contractId: string
  contractName: string
  vendorName: string
  metric: ThresholdMetricKey
  termId: string
  termName: string
  currentMetricValue: number
  currentTierNumber: number
  currentRebatePerPeriod: number
  nextTierNumber: number | null
  nextTierThreshold: number | null
  nextRebatePerPeriod: number | null
  metricGap: number | null
  annualUplift: number | null
}

export function buildThresholdOpportunity(input: {
  contract: { id: string; name: string; vendorName: string }
  term: {
    id: string
    termName: string
    termType: string
    evaluationPeriod: string | null
    tiers: readonly { tierNumber: number; spendMin: unknown; rebateValue: unknown; rebateType: string | null }[]
  }
  metricValue: number
  openWindowMatchedSpend: number
}): ThresholdOpportunity | null {
  const { contract, term, metricValue, openWindowMatchedSpend } = input
  const metric: ThresholdMetricKey =
    term.termType === "market_share" ? "currentMarketShare" : "complianceRate"
  const sortedTiers = term.tiers
    .map((tier) => ({
      tierNumber: tier.tierNumber,
      threshold: Number(tier.spendMin ?? 0),
      rebate: fixedTierPayout(
        thresholdTierPayout(tier, contract.id, "getThresholdOpportunities"),
        openWindowMatchedSpend,
      ),
    }))
    .sort((a, b) => a.threshold - b.threshold)
  if (sortedTiers.length === 0) return null

  const resolved = resolveTierBy(metricValue, sortedTiers, (tier) => tier.threshold, "EXCLUSIVE")
  const currentIdx = resolved ? sortedTiers.indexOf(resolved) : -1
  const nextTier = currentIdx + 1 < sortedTiers.length ? sortedTiers[currentIdx + 1]! : null
  const periodsPerYear = 12 / evaluationWidthMonths(term.evaluationPeriod ?? "annual")
  const currentRebatePerPeriod = resolved ? resolved.rebate : 0

  return {
    contractId: contract.id,
    contractName: contract.name,
    vendorName: contract.vendorName,
    metric,
    termId: term.id,
    termName: term.termName,
    currentMetricValue: metricValue,
    currentTierNumber: resolved ? resolved.tierNumber : 0,
    currentRebatePerPeriod,
    nextTierNumber: nextTier?.tierNumber ?? null,
    nextTierThreshold: nextTier?.threshold ?? null,
    nextRebatePerPeriod: nextTier?.rebate ?? null,
    metricGap: nextTier ? nextTier.threshold - metricValue : null,
    annualUplift: nextTier ? (nextTier.rebate - currentRebatePerPeriod) * periodsPerYear : null,
  }
}

export function sortThresholdOpportunities(rows: ThresholdOpportunity[]): ThresholdOpportunity[] {
  return [...rows].sort((a, b) => {
    if (a.metricGap == null && b.metricGap == null) return 0
    if (a.metricGap == null) return 1
    if (b.metricGap == null) return -1
    return a.metricGap - b.metricGap
  })
}
