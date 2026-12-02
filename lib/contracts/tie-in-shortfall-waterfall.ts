export interface ShortfallPeriodInput {
  periodNumber: number
  scheduledDueBase: number
  rebateEarned: number
}

export interface ShortfallPeriodRow {
  periodNumber: number
  scheduledDue: number
  rebateEarned: number
  periodShortfall: number
  carriedForwardBalance: number
  runningBalance: number
}

export function buildShortfallWaterfall(
  periods: ShortfallPeriodInput[],
  handling: "carry_forward" | "bill_immediately",
): ShortfallPeriodRow[] {
  const rows: ShortfallPeriodRow[] = []
  let carriedForwardBalance = 0

  for (const period of periods) {
    if (handling === "bill_immediately") {
      const scheduledDue = period.scheduledDueBase
      const periodShortfall = scheduledDue - period.rebateEarned
      rows.push({
        periodNumber: period.periodNumber,
        scheduledDue,
        rebateEarned: period.rebateEarned,
        periodShortfall,
        carriedForwardBalance: 0,
        runningBalance: 0,
      })
      continue
    }

    const scheduledDue = period.scheduledDueBase + carriedForwardBalance
    const periodShortfall = scheduledDue - period.rebateEarned
    const runningBalance = Math.max(0, periodShortfall)
    rows.push({
      periodNumber: period.periodNumber,
      scheduledDue,
      rebateEarned: period.rebateEarned,
      periodShortfall,
      carriedForwardBalance,
      runningBalance,
    })
    carriedForwardBalance = runningBalance
  }

  return rows
}
