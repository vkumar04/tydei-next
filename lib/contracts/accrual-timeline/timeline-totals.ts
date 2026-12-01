import {
  sumEarnedRebatesLifetime,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"

export type AccrualTimelineTotals = {
  earned: number
  projected: number
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100
}

type TotalsRow = {
  projectedAmount?: number
  isPeriodSubtotal?: boolean
}

export function computeTimelineTotals(
  rows: ReadonlyArray<TotalsRow>,
  ledger: readonly EarnedRebateLike[],
  asOf: Date = new Date(),
): AccrualTimelineTotals {
  const projected = rows.reduce(
    (sum, r) => (r.isPeriodSubtotal ? sum : sum + Number(r.projectedAmount ?? 0)),
    0,
  )
  return {
    earned: roundCents(sumEarnedRebatesLifetime(ledger, asOf)),
    projected: roundCents(projected),
  }
}

export function withTimelineTotals<T extends { rows: ReadonlyArray<TotalsRow> }>(
  result: T,
  ledger: readonly EarnedRebateLike[],
  asOf: Date = new Date(),
): T & { totals: AccrualTimelineTotals } {
  return { ...result, totals: computeTimelineTotals(result.rows, ledger, asOf) }
}
