import {
  sumCollectedRebates,
  type CollectedRebateLike,
} from "@/lib/contracts/rebate-collected-filter"

export interface RebateCapitalAppliedLike extends CollectedRebateLike {}

export function sumRebateAppliedToCapital(
  rebates: readonly RebateCapitalAppliedLike[],
  contractType: string | null | undefined,
): number {
  if (contractType !== "tie_in" && contractType !== "capital") return 0
  return sumCollectedRebates(rebates)
}
