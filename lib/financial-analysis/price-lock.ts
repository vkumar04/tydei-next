export interface PriceLockInput {
  annualSpend: number
  years: number
  marketDeclineRate: number
}

export interface PriceLockResult {
  yearlyCost: number[]
  totalOpportunityCost: number
}

export function computePriceLockCost(input: PriceLockInput): PriceLockResult {
  const { annualSpend, years, marketDeclineRate } = input
  const yearlyCost: number[] = []
  let total = 0

  for (let i = 0; i < years; i++) {
    const marketPrice = annualSpend * Math.pow(1 - marketDeclineRate, i + 1)
    const cost = annualSpend - marketPrice
    yearlyCost.push(cost)
    total += cost
  }

  return { yearlyCost, totalOpportunityCost: total }
}
