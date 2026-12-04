import { getPeriodRangeStart } from "@/lib/dates/period-range"
import type { CollectedRebateLike } from "@/lib/contracts/rebate-collected-filter"
import type { EarnedRebateLike } from "@/lib/contracts/rebate-earned-filter"
import {
  splitCollectedOnRebatesEarnedInWindow,
  splitCollectedRebates,
  splitCollectedRebatesInWindow,
  splitEarnedRebatesInWindow,
  splitEarnedRebatesLifetime,
  type ContractTypedRebate,
  type RebateCapitalSplit,
} from "@/lib/contracts/rebate-capital-filter"
import type { KPIInput } from "@/lib/dashboard/kpi-calc"

export interface DashboardRebateSplit {
  earnedYTD: RebateCapitalSplit
  collectedYTD: RebateCapitalSplit
  collectedOfEarnedYTD: RebateCapitalSplit
  earnedLifetime: RebateCapitalSplit
  collectedLifetime: RebateCapitalSplit
  collectedOfEarnedLifetime: RebateCapitalSplit
}

export type DashboardRebateRow = ContractTypedRebate & EarnedRebateLike & CollectedRebateLike

export function buildDashboardRebateSplit(
  rows: readonly DashboardRebateRow[],
  referenceDate: Date,
): DashboardRebateSplit {
  const ytdStart = getPeriodRangeStart("ytd", referenceDate)
  return {
    earnedYTD: splitEarnedRebatesInWindow(rows, ytdStart, referenceDate),
    collectedYTD: splitCollectedRebatesInWindow(rows, ytdStart, referenceDate),
    collectedOfEarnedYTD: splitCollectedOnRebatesEarnedInWindow(rows, ytdStart, referenceDate),
    earnedLifetime: splitEarnedRebatesLifetime(rows, referenceDate),
    collectedLifetime: splitCollectedRebates(rows),
    collectedOfEarnedLifetime: splitCollectedOnRebatesEarnedInWindow(rows, null, referenceDate),
  }
}

export function dashboardRebateAggFromSplit(
  split: DashboardRebateSplit,
): KPIInput["rebateAgg"] {
  return {
    earnedYTD: split.earnedYTD.total,
    collectedYTD: split.collectedYTD.total,
    collectedOfEarnedYTD: split.collectedOfEarnedYTD.total,
    earnedLifetime: split.earnedLifetime.total,
    collectedLifetime: split.collectedLifetime.total,
    collectedOfEarnedLifetime: split.collectedOfEarnedLifetime.total,
  }
}
