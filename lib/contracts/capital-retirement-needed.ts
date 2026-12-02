export interface CapitalRetirementNeededInput {
  capitalAmount: number
  rebatesApplied: number
  monthsRemaining: number
  rebatePercent: number
}

export interface CapitalRetirementNeededResult {
  remainingCapital: number
  monthlySpendNeeded: number | null
  annualSpendNeeded: number | null
}

export function computeCapitalRetirementNeeded(
  input: CapitalRetirementNeededInput,
): CapitalRetirementNeededResult {
  const remainingCapital = Math.max(
    input.capitalAmount - input.rebatesApplied,
    0,
  )
  if (remainingCapital === 0) {
    return { remainingCapital: 0, monthlySpendNeeded: 0, annualSpendNeeded: 0 }
  }
  if (input.rebatePercent <= 0 || input.monthsRemaining <= 0) {
    return { remainingCapital, monthlySpendNeeded: null, annualSpendNeeded: null }
  }
  const monthlyRebateNeeded = remainingCapital / input.monthsRemaining
  const monthlySpendNeeded = monthlyRebateNeeded / (input.rebatePercent / 100)
  return {
    remainingCapital,
    monthlySpendNeeded,
    annualSpendNeeded: monthlySpendNeeded * 12,
  }
}
