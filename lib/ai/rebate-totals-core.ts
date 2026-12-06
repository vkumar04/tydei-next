import { getPeriodRangeStart } from "@/lib/dates/period-range"
import { buildDashboardRebateSplit, type DashboardRebateRow } from "@/lib/dashboard/rebate-agg"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesInWindow,
  sumEarnedRebatesLifetime,
} from "@/lib/contracts/rebate-earned-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import type { RebateCapitalSplit } from "@/lib/contracts/rebate-capital-filter"

export const AI_REBATE_TOTALS_CONTRACT_LIMIT = 25

export const AI_REBATE_TOTALS_WINDOWS = ["ytd", "lifetime"] as const

export type AiRebateTotalsWindowKey = (typeof AI_REBATE_TOTALS_WINDOWS)[number]

export interface AiRebateTotalsWindow {
  from: string | null
  to: string
  earned: number
  earnedSplit: RebateCapitalSplit
  collectedOnEarned: number
  outstanding: number
  cashReceived: number
}

export interface AiRebateTotalsWindows {
  yearToDate?: AiRebateTotalsWindow
  lifetime?: AiRebateTotalsWindow
}

export interface AiRebateTotalsContract {
  contractId: string
  contractName: string
  earnedYTD: number
  earnedLifetime: number
  outstandingLifetime: number
}

export interface AiRebateTotals<Contract extends AiRebateTotalsContract>
  extends AiRebateTotalsWindows {
  basis: string
  window: AiRebateTotalsWindowKey | "both"
  contracts: Contract[]
  contractCount: number
}

export type AiRebateTotalsRow = DashboardRebateRow & { contractId: string }

export interface RankedAiRebateContract {
  contractId: string
  earnedYTD: number
  earnedLifetime: number
  outstandingLifetime: number
}

export interface AiRebateTotalsCore {
  window: AiRebateTotalsWindowKey | "both"
  windows: AiRebateTotalsWindows
  ranked: RankedAiRebateContract[]
  top: RankedAiRebateContract[]
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function windowTotals(
  rows: readonly AiRebateTotalsRow[],
  from: Date | null,
  asOf: Date,
  split: {
    earned: RebateCapitalSplit
    collectedOfEarned: RebateCapitalSplit
    cash: RebateCapitalSplit
  },
): AiRebateTotalsWindow {
  return {
    from: from ? isoDay(from) : null,
    to: isoDay(asOf),
    earned: split.earned.total,
    earnedSplit: split.earned,
    collectedOnEarned: split.collectedOfEarned.total,
    outstanding: sumOutstandingRebates(
      rows.filter((r) => isRebateEarnedInWindow(r, from, asOf)),
      asOf,
    ),
    cashReceived: split.cash.total,
  }
}

export function buildAiRebateTotalsCore(
  rows: readonly AiRebateTotalsRow[],
  asOf: Date,
  window: AiRebateTotalsWindowKey | null,
): AiRebateTotalsCore {
  const split = buildDashboardRebateSplit(rows, asOf)
  const ytdStart = getPeriodRangeStart("ytd", asOf)

  const byContract = new Map<string, AiRebateTotalsRow[]>()
  for (const r of rows) {
    const list = byContract.get(r.contractId) ?? []
    list.push(r)
    byContract.set(r.contractId, list)
  }
  const ranked = [...byContract.entries()]
    .map(([contractId, list]) => ({
      contractId,
      earnedYTD: sumEarnedRebatesInWindow(list, ytdStart, asOf),
      earnedLifetime: sumEarnedRebatesLifetime(list, asOf),
      outstandingLifetime: sumOutstandingRebates(list, asOf),
    }))
    .filter((c) => c.earnedLifetime !== 0 || c.outstandingLifetime !== 0)
    .sort((a, b) =>
      window === "lifetime"
        ? b.earnedLifetime - a.earnedLifetime || b.earnedYTD - a.earnedYTD
        : b.earnedYTD - a.earnedYTD || b.earnedLifetime - a.earnedLifetime,
    )

  const windows: AiRebateTotalsWindows = {}
  if (window !== "lifetime") {
    windows.yearToDate = windowTotals(rows, ytdStart, asOf, {
      earned: split.earnedYTD,
      collectedOfEarned: split.collectedOfEarnedYTD,
      cash: split.collectedYTD,
    })
  }
  if (window !== "ytd") {
    windows.lifetime = windowTotals(rows, null, asOf, {
      earned: split.earnedLifetime,
      collectedOfEarned: split.collectedOfEarnedLifetime,
      cash: split.collectedLifetime,
    })
  }

  return {
    window: window ?? "both",
    windows,
    ranked,
    top: ranked.slice(0, AI_REBATE_TOTALS_CONTRACT_LIMIT),
  }
}
