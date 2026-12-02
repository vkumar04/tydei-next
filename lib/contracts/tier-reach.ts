import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"

export const MS_PER_DAY = 86_400_000
const DAYS_PER_MONTH = 30
export const MIN_ELAPSED_SHARE_TO_JUDGE_REACH = 0.25
export const MIN_ELAPSED_DAYS_TO_JUDGE_REACH = 7
export const MAX_ELAPSED_DAYS_TO_JUDGE_REACH = 30
export const STALE_SPEND_DATA_DAYS = 14

export type TierReachUnjudgeableReason = "too_early" | "data_stale"

export interface TierReachWindow {
  start: Date
  end: Date
}

export interface TierReachClock {
  daysElapsed: number
  daysRemaining: number
  daysSinceData: number | null
}

export interface TierReach {
  daysElapsed: number
  daysRemaining: number
  periodDays: number
  daysSinceData: number | null
  dailySpendRate: number
  monthlySpendRate: number
  daysToReach: number
  monthsToReach: number
  projectedPeriodSpend: number
  reachable: boolean
  judgeable: boolean
  unjudgeableReason: TierReachUnjudgeableReason | null
}

export function tierReachWindow(input: {
  periodStart: Date | string
  periodEnd: Date | string
  contractEffectiveDate?: Date | null
  contractExpirationDate?: Date | null
  termEffectiveStart?: Date | null
  termEffectiveEnd?: Date | null
}): TierReachWindow {
  const start = Math.max(
    new Date(input.periodStart).getTime(),
    input.contractEffectiveDate ? input.contractEffectiveDate.getTime() : -Infinity,
    input.termEffectiveStart ? input.termEffectiveStart.getTime() : -Infinity,
  )
  const end = Math.min(
    new Date(input.periodEnd).getTime(),
    input.contractExpirationDate ? endOfDayUTC(input.contractExpirationDate).getTime() : Infinity,
    input.termEffectiveEnd ? endOfDayUTC(input.termEffectiveEnd).getTime() : Infinity,
  )
  return { start: new Date(start), end: new Date(Math.max(start, end)) }
}

export function minElapsedDaysToJudgeReach(periodDays: number): number {
  return Math.min(
    periodDays,
    Math.max(
      MIN_ELAPSED_DAYS_TO_JUDGE_REACH,
      Math.min(MAX_ELAPSED_DAYS_TO_JUDGE_REACH, MIN_ELAPSED_SHARE_TO_JUDGE_REACH * periodDays),
    ),
  )
}

export function tierReachClock(input: {
  window: TierReachWindow
  asOf: Date
  latestFeedDate: Date | string | null
}): TierReachClock {
  const startMs = input.window.start.getTime()
  const endMs = input.window.end.getTime()
  const asOfMs = input.asOf.getTime()
  const feedMs = input.latestFeedDate === null ? null : new Date(input.latestFeedDate).getTime()
  const dataThroughMs = feedMs === null ? asOfMs : Math.min(asOfMs, feedMs + MS_PER_DAY)
  const clockMs = asOfMs >= endMs ? endMs : Math.min(Math.max(dataThroughMs, startMs), endMs)
  return {
    daysElapsed: (clockMs - startMs) / MS_PER_DAY,
    daysRemaining: (endMs - clockMs) / MS_PER_DAY,
    daysSinceData: feedMs === null ? null : Math.max(0, (asOfMs - feedMs) / MS_PER_DAY),
  }
}

export function isFacilityFeedStale(daysSinceData: number | null): boolean {
  return daysSinceData === null || daysSinceData > STALE_SPEND_DATA_DAYS
}

export function tierReachFromDays(input: {
  spent: number
  spendGap: number
  daysElapsed: number
  daysRemaining: number
  daysSinceData: number | null
}): TierReach {
  const daysElapsed = Math.max(0, input.daysElapsed)
  const daysRemaining = Math.max(0, input.daysRemaining)
  const daysSinceData = input.daysSinceData === null ? null : Math.max(0, input.daysSinceData)
  const periodDays = daysElapsed + daysRemaining
  const spent = Math.max(0, input.spent)
  const dailySpendRate = daysElapsed > 0 ? spent / daysElapsed : 0
  const daysToReach =
    input.spendGap <= 0
      ? 0
      : dailySpendRate > 0
        ? input.spendGap / dailySpendRate
        : Number.POSITIVE_INFINITY
  const stale = isFacilityFeedStale(daysSinceData)
  const early = !(periodDays > 0 && daysElapsed >= minElapsedDaysToJudgeReach(periodDays))
  return {
    daysElapsed,
    daysRemaining,
    periodDays,
    daysSinceData,
    dailySpendRate,
    monthlySpendRate: dailySpendRate * DAYS_PER_MONTH,
    daysToReach,
    monthsToReach: daysToReach / DAYS_PER_MONTH,
    projectedPeriodSpend: spent + dailySpendRate * daysRemaining,
    reachable: daysToReach <= daysRemaining,
    judgeable: !stale && !early,
    unjudgeableReason: stale ? "data_stale" : early ? "too_early" : null,
  }
}

export function tierReach(input: {
  spent: number
  spendGap: number
  window: TierReachWindow
  asOf: Date
  latestFeedDate: Date | string | null
}): TierReach {
  return tierReachFromDays({
    spent: input.spent,
    spendGap: input.spendGap,
    ...tierReachClock(input),
  })
}
