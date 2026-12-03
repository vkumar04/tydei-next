import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"
import { opportunityStepKind } from "@/lib/rebate-optimizer/what-if"

export function rankOpportunities(
  opportunities: RebateOpportunity[],
): RebateOpportunity[] {
  return opportunities
    .filter((o) => opportunityStepKind(o) === "payable_step")
    .sort(
      (a, b) => b.projectedAdditionalRebate - a.projectedAdditionalRebate,
    )
}
