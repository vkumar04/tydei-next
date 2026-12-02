import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"

export function rankOpportunities(
  opportunities: RebateOpportunity[],
): RebateOpportunity[] {
  return opportunities
    .filter((o) => o.projectedAdditionalRebate > 0)
    .sort(
      (a, b) => b.projectedAdditionalRebate - a.projectedAdditionalRebate,
    )
}
