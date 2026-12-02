import type { RebateTier } from "../types"
import { tierBracketUpperBound } from "./determine-tier"
import { sortTiersAscending } from "./sort-tiers"
import { fixedTierPayout } from "./fixed-tier"

export function calculateMarginalRebate(
  eligibleAmount: number,
  tiers: RebateTier[],
  boundaryRule: "EXCLUSIVE" | "INCLUSIVE",
): {
  totalRebate: number
  brackets: Array<{
    tierNumber: number
    bracketSpend: number
    bracketRate: number
    bracketRebate: number
  }>
} {
  if (tiers.length === 0 || eligibleAmount <= 0) {
    return { totalRebate: 0, brackets: [] }
  }

  const sorted = sortTiersAscending(tiers)
  let total = 0
  const brackets: Array<{
    tierNumber: number
    bracketSpend: number
    bracketRate: number
    bracketRebate: number
  }> = []

  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i]!
    const upperBound = tierBracketUpperBound(sorted, i)

    const bracketSpend = Math.max(
      0,
      Math.min(eligibleAmount, upperBound) - tier.thresholdMin,
    )
    if (bracketSpend <= 0) {
      continue
    }

    const bracketRebate =
      tier.fixedRebateAmount != null
        ? fixedTierPayout(tier.fixedRebateAmount, eligibleAmount)
        : (bracketSpend * tier.rebateValue) / 100

    total += bracketRebate
    brackets.push({
      tierNumber: tier.tierNumber,
      bracketSpend,
      bracketRate: tier.rebateValue,
      bracketRebate,
    })

    void boundaryRule
  }

  return { totalRebate: total, brackets }
}
