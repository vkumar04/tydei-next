export interface CapitalBalancePeriod {
  periodStart: string
  paymentActual: number
  rebateEarned: number
}

export function computeRunningCapitalBalances(
  periods: CapitalBalancePeriod[],
  capitalRemainingBalance: number,
): number[] {
  const chronological = periods
    .map((_, i) => i)
    .sort((a, b) => periods[a].periodStart.localeCompare(periods[b].periodStart))

  const ending = Array.from({ length: periods.length }, () => capitalRemainingBalance)
  let running = capitalRemainingBalance
  for (let k = chronological.length - 1; k >= 0; k--) {
    const idx = chronological[k]
    ending[idx] = running
    running += periods[idx].paymentActual + periods[idx].rebateEarned
  }
  return ending
}
