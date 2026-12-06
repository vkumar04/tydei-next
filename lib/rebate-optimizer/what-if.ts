import { payableTierRebate } from "@/lib/contracts/accrual"
import {
  addsPayableRebate,
  payableRebateAtSpend,
  type PayableAtSpend,
} from "@/lib/contracts/open-period-payable"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import { fixedTierPayout, fixedTierProjectionBasis } from "@/lib/rebates/engine/shared/fixed-tier"
import { formatCurrency } from "@/lib/formatting"

export interface WhatIfTier {
  tierNumber: number
  spendMin: number
  rebateValue: number
  fixedRebateAmount: number | null
}

export interface OpportunityWhatIf {
  tiers: WhatIfTier[]
  method: RebateMethodName
  share: number
}

function clampShare(share: number): number {
  if (!Number.isFinite(share)) return 1
  return Math.min(1, Math.max(0, share))
}

export function whatIfPayableAtSpend(
  whatIf: OpportunityWhatIf,
  spend: number,
): PayableAtSpend {
  return payableRebateAtSpend({
    tierSpend: Number.isFinite(spend) ? Math.max(0, spend) : 0,
    tiers: whatIf.tiers,
    method: whatIf.method,
    share: clampShare(whatIf.share),
  })
}

export function whatIfTopTierPayableAtSpend(
  whatIf: OpportunityWhatIf,
  spend: number,
): number {
  const top = [...whatIf.tiers].sort((a, b) => a.spendMin - b.spendMin).at(-1)
  if (!top) return 0
  const safeSpend = Number.isFinite(spend) ? Math.max(0, spend) : 0
  const earned =
    top.fixedRebateAmount !== null
      ? fixedTierPayout(top.fixedRebateAmount, fixedTierProjectionBasis(safeSpend, top.spendMin))
      : (safeSpend * top.rebateValue) / 100
  return payableTierRebate({
    earned,
    tiers: whatIf.tiers,
    method: "cumulative",
    tierSpend: safeSpend,
    tierAchieved: top.tierNumber,
    share: clampShare(whatIf.share),
  })
}

export function hasPayableStep(additionalRebate: number): boolean {
  return addsPayableRebate(additionalRebate)
}

export type OpportunityStepKind = "payable_step" | "no_payable_step" | "at_top_tier"

export function opportunityStepKind(opportunity: {
  spendGap: number
  projectedAdditionalRebate: number
}): OpportunityStepKind {
  if (!(opportunity.spendGap > 0)) return "at_top_tier"
  return hasPayableStep(opportunity.projectedAdditionalRebate)
    ? "payable_step"
    : "no_payable_step"
}

export function noPayableStepReasonForShare(paidShare: number | null): string {
  if (paidShare !== null && clampShare(paidShare) <= 0) {
    return "Spend in scope so far is on carve-out items, which earn under the carve-out term, so this tier ladder pays $0 on it."
  }
  return "No higher tier pays more than the current one on this spend."
}

export function noPayableStepReason(whatIf: OpportunityWhatIf | null): string {
  return noPayableStepReasonForShare(whatIf ? whatIf.share : null)
}

export interface TierDipNote {
  tierNumber: number
  threshold: number
  bandEnd: number
  payable: number
  shortfall: number
}

export function tierDipNote(dip: TierDipNote, targetTier: number, targetThreshold: number): string {
  const band = `Tier ${dip.tierNumber} pays less than today: spend between ${formatCurrency(dip.threshold)} and ${formatCurrency(dip.bandEnd)} earns as little as ${formatCurrency(dip.payable)}, ${formatCurrency(dip.shortfall)} below the current rebate`
  if (dip.bandEnd >= targetThreshold) return `${band}, until Tier ${targetTier} is reached.`
  return `${band}. The first tier that pays more than today is Tier ${targetTier}, at ${formatCurrency(targetThreshold)}.`
}

export function opportunityTierRateLabel(
  ratePercent: number,
  fixedAmount: number | null,
): string {
  if (fixedAmount !== null) {
    return `${formatCurrency(fixedAmount)} flat`
  }
  return formatOpportunityRatePercent(ratePercent)
}

export function formatOpportunityRatePercent(ratePercent: number): string {
  const rate = Number.isFinite(ratePercent) ? ratePercent : 0
  return `${rate.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`
}

export interface AdditionalSpendProjection {
  newSpend: number
  newTier: number
  newRebatePercent: number
  newTierFixedAmount: number | null
  newRebate: number
  increase: number
}

export function projectAdditionalSpend(
  opportunity: { currentSpend: number; whatIf: OpportunityWhatIf | null },
  additionalSpend: number,
): AdditionalSpendProjection | null {
  if (!opportunity.whatIf) return null
  if (!Number.isFinite(additionalSpend) || additionalSpend <= 0) return null
  const newSpend = opportunity.currentSpend + additionalSpend
  const atNew = whatIfPayableAtSpend(opportunity.whatIf, newSpend)
  const atCurrent = whatIfPayableAtSpend(opportunity.whatIf, opportunity.currentSpend)
  return {
    newSpend,
    newTier: atNew.tierAchieved,
    newRebatePercent: atNew.rebatePercent,
    newTierFixedAmount:
      opportunity.whatIf.tiers.find((t) => t.tierNumber === atNew.tierAchieved)?.fixedRebateAmount ??
      null,
    newRebate: atNew.payable,
    increase: Math.max(0, atNew.payable - atCurrent.payable),
  }
}

export interface RebateUtilizationSummary {
  actualRebate: number
  maxPossibleRebate: number
  missedRebate: number
  utilizationPct: number
  spendToReachCeiling: number
  nonDollarThresholdCount: number
}

export function nonDollarThresholdNote(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? "1 term with a market-share, compliance or unit threshold is not included."
    : `${count} terms with market-share, compliance or unit thresholds are not included.`
}

export function summarizeRebateUtilization(
  opportunities: readonly {
    currentRebate: number
    currentSpend: number
    topTierThreshold: number
    whatIf: OpportunityWhatIf | null
  }[],
): RebateUtilizationSummary {
  let actualRebate = 0
  let maxPossibleRebate = 0
  let spendToReachCeiling = 0
  let nonDollarThresholdCount = 0
  for (const o of opportunities) {
    actualRebate += o.currentRebate
    const ceiling = o.whatIf
      ? whatIfTopTierPayableAtSpend(o.whatIf, o.currentSpend)
      : o.currentRebate
    maxPossibleRebate += Math.max(o.currentRebate, ceiling)
    if (o.whatIf) {
      spendToReachCeiling += Math.max(0, o.topTierThreshold - o.currentSpend)
    } else {
      nonDollarThresholdCount += 1
    }
  }
  return {
    actualRebate,
    maxPossibleRebate,
    missedRebate: Math.max(0, maxPossibleRebate - actualRebate),
    utilizationPct: maxPossibleRebate > 0 ? (actualRebate / maxPossibleRebate) * 100 : 0,
    spendToReachCeiling,
    nonDollarThresholdCount,
  }
}

export function nextTierRebateLabel(opportunity: {
  nextTierNumber: number
  nextRebateRate: number
  whatIf: OpportunityWhatIf
}): string {
  const tier = opportunity.whatIf.tiers.find((t) => t.tierNumber === opportunity.nextTierNumber)
  return `${opportunityTierRateLabel(opportunity.nextRebateRate, tier?.fixedRebateAmount ?? null)} rebate`
}
