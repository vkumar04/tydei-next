export interface RebateProjectionInput {
  annualSpend: number
  rebateRate: number
  years: number
  growthRatePerYear: number
}

export interface RebateProjectionResult {
  yearlyRebates: number[]
  totalRebate: number
}

export function projectRebates(
  input: RebateProjectionInput,
): RebateProjectionResult {
  const { annualSpend, rebateRate, years, growthRatePerYear } = input
  const yearlyRebates: number[] = []
  let total = 0

  for (let t = 0; t < years; t++) {
    const projectedSpend = annualSpend * Math.pow(1 + growthRatePerYear, t)
    const rebate = projectedSpend * rebateRate
    yearlyRebates.push(rebate)
    total += rebate
  }

  return { yearlyRebates, totalRebate: total }
}
