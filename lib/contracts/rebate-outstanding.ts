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

export function rebatePeriodEnded(
  row: Pick<OutstandingRebateLike, "payPeriodEnd">,
  today: Date = new Date(),
): boolean {
  if (row.payPeriodEnd == null) return false
  const end = row.payPeriodEnd instanceof Date ? row.payPeriodEnd : new Date(row.payPeriodEnd)
  return !Number.isNaN(end.getTime()) && end.getTime() <= today.getTime()
}

export function sumOutstandingRebates(
  rebates: readonly OutstandingRebateLike[],
  today: Date = new Date(),
): number {
  const ended = rebates.filter((r) => rebatePeriodEnded(r, today))
  return rebateOutstanding(
    sumEarnedRebatesLifetime(ended, today),
    sumCollectedRebates(ended),
  )
}

export function isRebateAdjustmentRow(row: OutstandingRebateLike): boolean {
  return row.collectionDate == null && Number(row.rebateEarned ?? 0) < 0
}

export type OutstandingKind = "due" | "credit" | "settled"

export interface OutstandingPresentation {
  kind: OutstandingKind
  label: "Outstanding" | "Credit (overpaid)"
  magnitude: number
}

export function presentOutstanding(amount: number): OutstandingPresentation {
  const cents = Math.round(amount * 100)
  if (cents < 0) return { kind: "credit", label: "Credit (overpaid)", magnitude: -amount }
  if (cents === 0) return { kind: "settled", label: "Outstanding", magnitude: 0 }
  return { kind: "due", label: "Outstanding", magnitude: amount }
}

export function outstandingClause(amount: number, format: (n: number) => string): string {
  const p = presentOutstanding(amount)
  if (p.kind === "credit") return `with a ${format(p.magnitude)} credit (overpaid)`
  if (p.kind === "settled") return "with nothing outstanding"
  return `with ${format(p.magnitude)} still outstanding`
}
