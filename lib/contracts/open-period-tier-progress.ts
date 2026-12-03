import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import {
  openPeriodStepForTerm,
  openPeriodTermFor,
  openPeriodTermState,
  type ContractOpenPeriodProjection,
} from "@/lib/contracts/open-period-projection"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import {
  noPayableStepReasonForShare,
  opportunityStepKind,
  type OpportunityStepKind,
  type TierDipNote,
} from "@/lib/rebate-optimizer/what-if"
import {
  tierReach,
  tierReachWindow,
  type TierReachUnjudgeableReason,
} from "@/lib/contracts/tier-reach"

type AccrualTerm = AccrualContract["terms"][number]

export type TierProgressContract = Pick<AccrualContract, "effectiveDate" | "expirationDate"> & {
  terms: readonly AccrualTerm[]
}

export interface OpenPeriodTierProgress {
  termId: string
  periodStart: string
  periodEnd: string
  tierSpend: number
  currentTier: number
  currentPayable: number
  nextTierNumber: number | null
  nextTierThreshold: number | null
  spendGap: number
  additional: number
  stepKind: OpportunityStepKind
  noPayableStepReason: string | null
  dip: TierDipNote | null
  daysElapsed: number
  periodDays: number
  monthlySpendRate: number
  monthsToNextTier: number | null
  reachableThisPeriod: boolean
  reachJudgeable: boolean
  reachUnjudgeableReason: TierReachUnjudgeableReason | null
  latestSpendDate: string | null
  latestFeedDate: string | null
}

export function openPeriodLadderTerm<T extends AccrualTerm>(
  terms: readonly T[],
  projection: ContractOpenPeriodProjection,
): T | null {
  return openPeriodTermFor(terms, projection.terms, hasSpendDollarTierLadder)
}

export function openPeriodTierProgress(
  contract: TierProgressContract,
  projection: ContractOpenPeriodProjection,
  asOf: Date,
  latestFeedDate: Date | null,
): OpenPeriodTierProgress | null {
  const term = openPeriodLadderTerm(contract.terms, projection)
  if (!term) return null
  const state = openPeriodTermState(projection, term.id)
  if (!state) return null
  const step = openPeriodStepForTerm(term, state)
  const window = tierReachWindow({
    periodStart: state.periodStart,
    periodEnd: state.periodEnd,
    contractEffectiveDate: contract.effectiveDate,
    contractExpirationDate: contract.expirationDate,
    termEffectiveStart: term.effectiveStart,
    termEffectiveEnd: term.effectiveEnd,
  })
  const reach = tierReach({
    spent: state.tierSpend,
    spendGap: step.spendGap,
    window,
    asOf,
    latestFeedDate,
  })
  const stepKind = opportunityStepKind({
    spendGap: step.spendGap,
    projectedAdditionalRebate: step.additional,
  })
  return {
    termId: term.id,
    periodStart: window.start.toISOString(),
    periodEnd: window.end.toISOString(),
    tierSpend: state.tierSpend,
    currentTier: step.currentTier,
    currentPayable: step.currentPayable,
    nextTierNumber: step.nextTier?.tierNumber ?? null,
    nextTierThreshold: step.nextTier ? Number(step.nextTier.spendMin) : null,
    spendGap: step.spendGap,
    additional: step.additional,
    stepKind,
    noPayableStepReason:
      stepKind === "no_payable_step" ? noPayableStepReasonForShare(state.share) : null,
    dip: step.dip,
    daysElapsed: reach.daysElapsed,
    periodDays: reach.periodDays,
    monthlySpendRate: reach.monthlySpendRate,
    monthsToNextTier:
      step.nextTier && Number.isFinite(reach.monthsToReach) ? reach.monthsToReach : null,
    reachableThisPeriod: step.nextTier ? reach.reachable : false,
    reachJudgeable: reach.judgeable,
    reachUnjudgeableReason: reach.unjudgeableReason,
    latestSpendDate: state.latestSpendDate,
    latestFeedDate: latestFeedDate ? latestFeedDate.toISOString() : null,
  }
}
