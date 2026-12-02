import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import {
  fixedTierPayout,
  fixedTierProjectionBasis,
} from "@/lib/rebates/engine/shared/fixed-tier"
import { evaluationWidthMonths } from "@/lib/contracts/recompute/accrual-windows"
import {
  marketShareTierPeriodPayment,
  thresholdTierPayout,
  type ThresholdPeriodBasis,
} from "@/lib/contracts/threshold-tier-payout"
import { tierReachClock } from "@/lib/contracts/tier-reach"
import type { TermOpenWindowSpend } from "@/lib/contracts/open-period-projection"

export type ThresholdMetricKey = "complianceRate" | "currentMarketShare"

export const THRESHOLD_PROJECTION_LABEL = "if spend lands this period"

const PAYOUT_SOURCE = "getThresholdOpportunities"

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
  projectedCurrentRebatePerPeriod: number
  nextTierNumber: number | null
  nextTierThreshold: number | null
  projectedNextRebatePerPeriod: number | null
  metricGap: number | null
  projectedAnnualUplift: number | null
}

type ThresholdTier = {
  tierNumber: number
  spendMin: unknown
  rebateValue: unknown
  rebateType: string | null
}

export type ThresholdOpenWindow = Pick<
  TermOpenWindowSpend,
  "qualifying" | "paying" | "quantity" | "coverage" | "latestSpendDate" | "periodStart" | "periodEnd"
>

export function thresholdTierPeriodAmount(
  termType: string,
  tier: Pick<ThresholdTier, "rebateValue" | "rebateType">,
  basis: ThresholdPeriodBasis,
  contractId: string,
): number {
  if (termType === "market_share") {
    return marketShareTierPeriodPayment(tier, basis, contractId, PAYOUT_SOURCE)
  }
  return fixedTierPayout(thresholdTierPayout(tier, contractId, PAYOUT_SOURCE), basis.qualifyingSpend)
}

export function thresholdGrowthBaselinePerPeriod(term: {
  evaluationPeriod: string | null
  growthOnly?: boolean | null
  spendBaseline?: unknown
}): number {
  const baseline = term.spendBaseline == null ? 0 : Number(term.spendBaseline)
  return term.growthOnly === true && baseline > 0
    ? baseline * (evaluationWidthMonths(term.evaluationPeriod) / 12)
    : 0
}

export function openWindowBasis(
  window: ThresholdOpenWindow,
  growthBaselinePerPeriod: number,
): ThresholdPeriodBasis {
  return {
    qualifyingSpend: window.qualifying,
    paidSpend: window.paying,
    quantity: window.quantity,
    coverage: window.coverage,
    growthBaselinePerPeriod,
  }
}

export function projectedPeriodBasis(
  window: ThresholdOpenWindow,
  growthBaselinePerPeriod: number,
  asOf: Date,
): ThresholdPeriodBasis {
  const clock =
    window.periodStart && window.periodEnd
      ? tierReachClock({
          window: { start: new Date(window.periodStart), end: new Date(window.periodEnd) },
          asOf,
          latestSpendDate: window.latestSpendDate,
        })
      : null
  const scale =
    clock && clock.daysElapsed > 0
      ? (clock.daysElapsed + clock.daysRemaining) / clock.daysElapsed
      : 1
  return {
    qualifyingSpend: fixedTierProjectionBasis(window.qualifying * scale, 0),
    paidSpend: window.paying * scale,
    quantity: window.quantity * scale,
    coverage: window.coverage,
    growthBaselinePerPeriod,
  }
}

export function buildThresholdOpportunity(input: {
  contract: { id: string; name: string; vendorName: string }
  term: {
    id: string
    termName: string
    termType: string
    evaluationPeriod: string | null
    growthOnly?: boolean | null
    spendBaseline?: unknown
    tiers: readonly ThresholdTier[]
  }
  metricValue: number
  openWindow: ThresholdOpenWindow
  asOf: Date
}): ThresholdOpportunity | null {
  const { contract, term, metricValue, openWindow, asOf } = input
  const metric: ThresholdMetricKey =
    term.termType === "market_share" ? "currentMarketShare" : "complianceRate"
  const growth = thresholdGrowthBaselinePerPeriod(term)
  const actual = openWindowBasis(openWindow, growth)
  const projected = projectedPeriodBasis(openWindow, growth, asOf)
  const sortedTiers = term.tiers
    .map((tier) => ({
      tierNumber: tier.tierNumber,
      threshold: Number(tier.spendMin ?? 0),
      actual: thresholdTierPeriodAmount(term.termType, tier, actual, contract.id),
      projected: thresholdTierPeriodAmount(term.termType, tier, projected, contract.id),
    }))
    .sort((a, b) => a.threshold - b.threshold)
  if (sortedTiers.length === 0) return null

  const resolved = resolveTierBy(metricValue, sortedTiers, (tier) => tier.threshold, "EXCLUSIVE")
  const currentIdx = resolved ? sortedTiers.indexOf(resolved) : -1
  const nextTier = currentIdx + 1 < sortedTiers.length ? sortedTiers[currentIdx + 1]! : null
  const periodsPerYear = 12 / evaluationWidthMonths(term.evaluationPeriod ?? "annual")
  const projectedCurrent = resolved ? resolved.projected : 0

  return {
    contractId: contract.id,
    contractName: contract.name,
    vendorName: contract.vendorName,
    metric,
    termId: term.id,
    termName: term.termName,
    currentMetricValue: metricValue,
    currentTierNumber: resolved ? resolved.tierNumber : 0,
    currentRebatePerPeriod: resolved ? resolved.actual : 0,
    projectedCurrentRebatePerPeriod: projectedCurrent,
    nextTierNumber: nextTier?.tierNumber ?? null,
    nextTierThreshold: nextTier?.threshold ?? null,
    projectedNextRebatePerPeriod: nextTier?.projected ?? null,
    metricGap: nextTier ? nextTier.threshold - metricValue : null,
    projectedAnnualUplift: nextTier ? (nextTier.projected - projectedCurrent) * periodsPerYear : null,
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
