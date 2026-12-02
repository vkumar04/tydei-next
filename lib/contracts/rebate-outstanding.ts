import {
  sumCollectedRebates,
  type CollectedRebateLike,
} from "@/lib/contracts/rebate-collected-filter"
import {
  sumEarnedRebatesLifetime,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"

export interface OutstandingRebateLike extends EarnedRebateLike, CollectedRebateLike {}

export function rebateOutstanding(earned: number, collected: number): number {
  return earned - collected
}

export function sumOutstandingRebates(
  rebates: readonly OutstandingRebateLike[],
  today: Date = new Date(),
): number {
  return rebateOutstanding(
    sumEarnedRebatesLifetime(rebates, today),
    sumCollectedRebates(rebates),
  )
}

export function isRebateAdjustmentRow(row: OutstandingRebateLike): boolean {
  return row.collectionDate == null && Number(row.rebateEarned ?? 0) < 0
}
