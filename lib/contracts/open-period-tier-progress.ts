import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import {
  openPeriodStepForTerm,
  openPeriodTermFor,
  openPeriodTermState,
  type ContractOpenPeriodProjection,
} from "@/lib/contracts/open-period-projection"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { daysUntil, tierReach } from "@/lib/contracts/tier-reach"

type AccrualTerm = AccrualContract["terms"][number]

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
  monthsElapsed: number
  monthlySpendRate: number
  monthsToNextTier: number | null
  reachableThisPeriod: boolean
}

export function monthsElapsedSince(periodStart: Date, asOf: Date): number {
  const months =
    (asOf.getUTCFullYear() - periodStart.getUTCFullYear()) * 12 +
    (asOf.getUTCMonth() - periodStart.getUTCMonth()) +
    (asOf.getUTCDate() - periodStart.getUTCDate()) / 30
  return Math.max(1, months)
}

export function openPeriodLadderTerm<T extends AccrualTerm>(
  terms: readonly T[],
  projection: ContractOpenPeriodProjection,
): T | null {
  return openPeriodTermFor(terms, projection.terms, hasSpendDollarTierLadder)
}

export function openPeriodTierProgress(
  terms: readonly AccrualTerm[],
  projection: ContractOpenPeriodProjection,
  asOf: Date,
): OpenPeriodTierProgress | null {
  const term = openPeriodLadderTerm(terms, projection)
  if (!term) return null
  const state = openPeriodTermState(projection, term.id)
  if (!state) return null
  const step = openPeriodStepForTerm(term, state)
  const monthsElapsed = monthsElapsedSince(new Date(state.periodStart), asOf)
  const monthlySpendRate = state.tierSpend / monthsElapsed
  const reach = step.nextTier
    ? tierReach({
        spendGap: step.spendGap,
        monthlySpendRate,
        daysRemaining: daysUntil(new Date(state.periodEnd), asOf),
      })
    : null
  return {
    termId: term.id,
    periodStart: state.periodStart,
    periodEnd: state.periodEnd,
    tierSpend: state.tierSpend,
    currentTier: step.currentTier,
    currentPayable: step.currentPayable,
    nextTierNumber: step.nextTier?.tierNumber ?? null,
    nextTierThreshold: step.nextTier ? Number(step.nextTier.spendMin) : null,
    spendGap: step.spendGap,
    additional: step.additional,
    monthsElapsed,
    monthlySpendRate,
    monthsToNextTier: reach && Number.isFinite(reach.monthsToReach) ? reach.monthsToReach : null,
    reachableThisPeriod: reach?.reachable ?? false,
  }
}
