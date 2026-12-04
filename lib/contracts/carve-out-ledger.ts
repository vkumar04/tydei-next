import {
  AUTO_CARVE_OUT_PREFIX,
  AUTO_TRUE_UP_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  sumEarnedRebatesLifetime,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"

export interface CarveOutLedgerRow extends EarnedRebateLike {
  notes: string | null
}

export function isCarveOutTermLedgerRow(
  notes: string | null | undefined,
  carveOutTermIds: ReadonlySet<string>,
): boolean {
  if (!notes) return false
  for (const prefix of [AUTO_CARVE_OUT_PREFIX, AUTO_TRUE_UP_PREFIX]) {
    if (!notes.startsWith(`${prefix} term:`)) continue
    const rest = notes.slice(`${prefix} term:`.length)
    const termId = rest.split(/\s/, 1)[0] ?? ""
    return carveOutTermIds.has(termId)
  }
  return false
}

export function sumEarnedCarveOutRebates(
  rows: readonly CarveOutLedgerRow[],
  carveOutTermIds: ReadonlySet<string>,
  today: Date = new Date(),
): number {
  return sumEarnedRebatesLifetime(
    rows.filter((r) => isCarveOutTermLedgerRow(r.notes, carveOutTermIds)),
    today,
  )
}
