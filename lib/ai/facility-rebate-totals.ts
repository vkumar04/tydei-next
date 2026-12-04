import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { getPeriodRangeStart } from "@/lib/dates/period-range"
import {
  loadFacilityDashboardRebateRows,
  type FacilityDashboardRebateRow,
} from "@/lib/dashboard/kpi-summary"
import { buildDashboardRebateSplit } from "@/lib/dashboard/rebate-agg"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesInWindow,
} from "@/lib/contracts/rebate-earned-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import type { RebateCapitalSplit } from "@/lib/contracts/rebate-capital-filter"

export const AI_REBATE_TOTALS_CONTRACT_LIMIT = 25

export interface AiRebateTotalsWindow {
  from: string | null
  to: string
  earned: number
  earnedSplit: RebateCapitalSplit
  collectedOnEarned: number
  outstanding: number
  cashReceived: number
}

export interface AiRebateTotalsContract {
  contractId: string
  contractName: string
  vendor: string
  earnedYTD: number
  earnedLifetime: number
  outstanding: number
}

export interface FacilityAiRebateTotals {
  basis: string
  yearToDate: AiRebateTotalsWindow
  lifetime: AiRebateTotalsWindow
  contracts: AiRebateTotalsContract[]
  contractCount: number
}

const BASIS =
  "Earned rebates come from the rebate ledger: rows whose pay period ended in the window. Collected on earned is what was collected against those rows, outstanding is earned minus collected on those rows, and cash received is every collection dated in the window. Capital paydown is the part applied to equipment balances on tie-in and capital contracts. These are the dashboard's figures: only rebates recorded for this facility, on contracts it owns or participates in. On a contract shared with other facilities, getContractPerformance covers the whole contract and can show more. Open-period projections are not included."

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function windowTotals(
  rows: readonly FacilityDashboardRebateRow[],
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

export async function loadFacilityAiRebateTotals(
  facilityId: string,
  asOf: Date = new Date(),
): Promise<FacilityAiRebateTotals> {
  const rows = await loadFacilityDashboardRebateRows(facilityId)
  const split = buildDashboardRebateSplit(rows, asOf)
  const ytdStart = getPeriodRangeStart("ytd", asOf)

  const byContract = new Map<string, FacilityDashboardRebateRow[]>()
  for (const r of rows) {
    const list = byContract.get(r.contractId) ?? []
    list.push(r)
    byContract.set(r.contractId, list)
  }
  const ranked = [...byContract.entries()]
    .map(([contractId, list]) => ({
      contractId,
      earnedYTD: sumEarnedRebatesInWindow(list, ytdStart, asOf),
      earnedLifetime: sumEarnedRebatesInWindow(list, null, asOf),
      outstanding: sumOutstandingRebates(list, asOf),
    }))
    .filter((c) => c.earnedLifetime !== 0 || c.outstanding !== 0)
    .sort((a, b) => b.earnedYTD - a.earnedYTD || b.earnedLifetime - a.earnedLifetime)
  const top = ranked.slice(0, AI_REBATE_TOTALS_CONTRACT_LIMIT)
  const names =
    top.length === 0
      ? []
      : await prisma.contract.findMany({
          where: {
            AND: [contractsOwnedByFacility(facilityId), { id: { in: top.map((c) => c.contractId) } }],
          },
          select: { id: true, name: true, vendor: { select: { name: true } } },
        })
  const nameById = new Map(names.map((c) => [c.id, c]))

  return {
    basis: BASIS,
    yearToDate: windowTotals(rows, ytdStart, asOf, {
      earned: split.earnedYTD,
      collectedOfEarned: split.collectedOfEarnedYTD,
      cash: split.collectedYTD,
    }),
    lifetime: windowTotals(rows, null, asOf, {
      earned: split.earnedLifetime,
      collectedOfEarned: split.collectedOfEarnedLifetime,
      cash: split.collectedLifetime,
    }),
    contracts: top.flatMap((c) => {
      const named = nameById.get(c.contractId)
      if (!named) return []
      return [{ ...c, contractName: named.name, vendor: named.vendor.name }]
    }),
    contractCount: ranked.length,
  }
}
