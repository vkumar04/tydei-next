import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"

export const MS_PER_DAY = 86_400_000
const DAYS_PER_MONTH = 30
export const MIN_ELAPSED_SHARE_TO_JUDGE_REACH = 0.25
export const MIN_ELAPSED_DAYS_TO_JUDGE_REACH = 7

export interface TierReachWindow {
  start: Date
  end: Date
}

export interface TierReach {
  daysElapsed: number
  daysRemaining: number
  periodDays: number
  dailySpendRate: number
  monthlySpendRate: number
  daysToReach: number
  monthsToReach: number
  projectedPeriodSpend: number
  reachable: boolean
  judgeable: boolean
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
    Math.max(MIN_ELAPSED_DAYS_TO_JUDGE_REACH, MIN_ELAPSED_SHARE_TO_JUDGE_REACH * periodDays),
  )
}

export function tierReachFromDays(input: {
  spent: number
  spendGap: number
  daysElapsed: number
  daysRemaining: number
}): TierReach {
  const daysElapsed = Math.max(0, input.daysElapsed)
  const daysRemaining = Math.max(0, input.daysRemaining)
  const periodDays = daysElapsed + daysRemaining
  const spent = Math.max(0, input.spent)
  const dailySpendRate = daysElapsed > 0 ? spent / daysElapsed : 0
  const daysToReach =
    input.spendGap <= 0
      ? 0
      : dailySpendRate > 0
        ? input.spendGap / dailySpendRate
        : Number.POSITIVE_INFINITY
  return {
    daysElapsed,
    daysRemaining,
    periodDays,
    dailySpendRate,
    monthlySpendRate: dailySpendRate * DAYS_PER_MONTH,
    daysToReach,
    monthsToReach: daysToReach / DAYS_PER_MONTH,
    projectedPeriodSpend: spent + dailySpendRate * daysRemaining,
    reachable: daysToReach <= daysRemaining,
    judgeable: periodDays > 0 && daysElapsed >= minElapsedDaysToJudgeReach(periodDays),
  }
}

export function tierReach(input: {
  spent: number
  spendGap: number
  window: TierReachWindow
  asOf: Date
}): TierReach {
  const asOfMs = Math.min(
    Math.max(input.asOf.getTime(), input.window.start.getTime()),
    input.window.end.getTime(),
  )
  return tierReachFromDays({
    spent: input.spent,
    spendGap: input.spendGap,
    daysElapsed: (asOfMs - input.window.start.getTime()) / MS_PER_DAY,
    daysRemaining: (input.window.end.getTime() - asOfMs) / MS_PER_DAY,
  })
}
