export const MS_PER_DAY = 86_400_000
const DAYS_PER_MONTH = 30

export interface TierReach {
  monthsToReach: number
  monthsRemaining: number
  reachable: boolean
}

export function daysUntil(end: Date, asOf: Date): number {
  return (end.getTime() - asOf.getTime()) / MS_PER_DAY
}

export function tierReach(input: {
  spendGap: number
  monthlySpendRate: number
  daysRemaining: number
}): TierReach {
  const monthsToReach =
    input.spendGap <= 0
      ? 0
      : input.monthlySpendRate > 0
        ? input.spendGap / input.monthlySpendRate
        : Number.POSITIVE_INFINITY
  const monthsRemaining = Math.max(0, input.daysRemaining) / DAYS_PER_MONTH
  return { monthsToReach, monthsRemaining, reachable: monthsToReach <= monthsRemaining }
}
