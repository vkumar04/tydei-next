export const MACRS_5Y_HALF_YEAR: readonly number[] = [
  0.2,
  0.32,
  0.192,
  0.1152,
  0.1152,
  0.0576,
]

export interface DepreciationEntry {
  year: number
  depreciationPercent: number
  depreciationAmount: number
  cumulativeDepreciation: number
  bookValue: number
  taxSavings: number
}

export interface BuildMacrsScheduleInput {
  capitalCost: number
  taxRate: number
}

export function buildMacrsSchedule(
  input: BuildMacrsScheduleInput,
): DepreciationEntry[] {
  const { capitalCost, taxRate } = input
  const schedule: DepreciationEntry[] = []
  let cumulative = 0

  for (let i = 0; i < MACRS_5Y_HALF_YEAR.length; i++) {
    const percent = MACRS_5Y_HALF_YEAR[i] as number
    const amount = capitalCost * percent
    cumulative += amount
    schedule.push({
      year: i + 1,
      depreciationPercent: percent,
      depreciationAmount: amount,
      cumulativeDepreciation: cumulative,
      bookValue: capitalCost - cumulative,
      taxSavings: amount * taxRate,
    })
  }

  return schedule
}
