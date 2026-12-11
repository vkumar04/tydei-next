import {
  openPeriodTierProgress,
  type TierProgressContract,
} from "@/lib/contracts/open-period-tier-progress"
import {
  openPeriodTermState,
  type ContractOpenPeriodProjection,
} from "@/lib/contracts/open-period-projection"
import { isContractInForce, type ContractLifecycleInput } from "@/lib/contracts/lifecycle-status"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"

export interface ProjectionPaceMiss {
  periodEnd: string
  projectedPeriodSpend: number
  threshold: number
}

export function projectionPaceMiss(
  contract: TierProgressContract & ContractLifecycleInput,
  projection: ContractOpenPeriodProjection,
  asOf: Date,
  latestFeedDate: Date | null,
): ProjectionPaceMiss | null {
  if (!isContractInForce(contract, asOf)) return null
  const progress = openPeriodTierProgress(contract, projection, asOf, latestFeedDate)
  if (!progress || progress.nextTierThreshold === null) return null
  const term = contract.terms.find((t) => t.tiers.length > 0)
  if (term?.id !== progress.termId) return null
  if (term.growthOnly && Number(term.spendBaseline ?? 0) > 0) return null
  if (term.tiers.some((t) => Number(t.spendMin) <= 0 && Number(t.rebateValue) > 0)) return null
  const periodEnd = openPeriodTermState(projection, term.id)?.periodEnd
  if (!periodEnd || new Date(progress.periodEnd) < new Date(periodEnd)) return null
  if (progress.currentPayable > 0 || progress.additional <= 0) return null
  if (!progress.reachJudgeable || progress.reachableThisPeriod) return null
  return {
    periodEnd: progress.periodEnd,
    projectedPeriodSpend: (progress.tierSpend * progress.periodDays) / progress.daysElapsed,
    threshold: progress.nextTierThreshold,
  }
}

export function projectionPaceNote(miss: ProjectionPaceMiss): string {
  return `On pace for ${formatCurrency(Math.floor(miss.projectedPeriodSpend))} by ${formatCalendarDate(miss.periodEnd)}, below the ${formatCurrency(miss.threshold)} needed for a rebate.`
}
