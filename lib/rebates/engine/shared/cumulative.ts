import type { RebateTier } from "../types"
import { determineTier } from "./determine-tier"
import { fixedTierPayout } from "./fixed-tier"

export function calculateCumulativeRebate(
  eligibleAmount: number,
  tiers: RebateTier[],
  boundaryRule: "EXCLUSIVE" | "INCLUSIVE",
): { rebate: number; tier: RebateTier | null } {
  const tier = determineTier(eligibleAmount, tiers, boundaryRule)
  if (!tier) return { rebate: 0, tier: null }

  if (tier.fixedRebateAmount != null) {
    return { rebate: fixedTierPayout(tier.fixedRebateAmount, eligibleAmount), tier }
  }

  const rebate = (eligibleAmount * tier.rebateValue) / 100
  return { rebate, tier }
}
