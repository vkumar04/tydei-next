import type { ContractFacilityLinks } from "@/lib/contracts/contract-facility-scope"
import {
  loadContractsRebateBasisDailySpend,
  type EarnedRateSpendContract,
} from "@/lib/contracts/contract-accrual-spend"
import {
  earnedRebateRate,
  type EarnedPeriodRow,
  type EarnedRateBasis,
} from "@/lib/contracts/contract-matched-spend"
import { isRebateEarnedInWindow } from "@/lib/contracts/rebate-earned-filter"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"

export type EarnedRateContract = ContractFacilityLinks &
  EarnedRateSpendContract & {
    id: string
    rebates?: readonly EarnedPeriodRow[] | null
  }

export async function loadContractsTrailingEarnedRate(
  contracts: readonly EarnedRateContract[],
  callerFacilityId: string,
  asOf: Date = new Date(),
): Promise<Map<string, EarnedRateBasis>> {
  const { start } = getTrailing12MonthWindow(asOf)
  return loadContractsEarnedRateInWindow(contracts, callerFacilityId, start, asOf)
}

export async function loadContractsEarnedRateInWindow(
  contracts: readonly EarnedRateContract[],
  callerFacilityId: string,
  windowStart: Date | null,
  asOf: Date,
): Promise<Map<string, EarnedRateBasis>> {
  const out = new Map<string, EarnedRateBasis>()
  const earning = contracts.filter((c) =>
    (c.rebates ?? []).some((r) => isRebateEarnedInWindow(r, windowStart, asOf)),
  )
  let earliest: Date | null = null
  for (const c of earning) {
    for (const r of c.rebates ?? []) {
      if (!isRebateEarnedInWindow(r, windowStart, asOf) || r.payPeriodStart == null) continue
      const s = new Date(r.payPeriodStart)
      if (Number.isNaN(s.getTime())) continue
      if (!earliest || s < earliest) earliest = s
    }
  }
  const daily = earliest
    ? await loadContractsRebateBasisDailySpend(earning, callerFacilityId, {
        from: earliest,
        to: asOf,
      })
    : new Map()
  for (const c of contracts) {
    out.set(c.id, earnedRebateRate(c.rebates ?? [], daily.get(c.id) ?? [], windowStart, asOf))
  }
  return out
}
