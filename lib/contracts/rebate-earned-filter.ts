import { getPeriodRangeStart } from "@/lib/dates/period-range"

interface DecimalLike {
  toString(): string
}

export interface EarnedRebateLike {
  payPeriodEnd: Date | string | null | undefined
  rebateEarned: DecimalLike | number | string | null | undefined
}

function coercePayPeriodEnd(
  value: Date | string | null | undefined,
): Date | null {
  if (value == null) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function sumEarnedRebatesLifetime(
  rebates: readonly EarnedRebateLike[],
  today: Date = new Date(),
): number {
  return sumEarnedRebatesInWindow(rebates, null, today)
}

export function sumEarnedRebatesYTD(
  rebates: readonly EarnedRebateLike[],
  today: Date = new Date(),
): number {
  return sumEarnedRebatesInWindow(
    rebates,
    getPeriodRangeStart("ytd", today),
    today,
  )
}

export function isRebateEarnedInWindow(
  rebate: Pick<EarnedRebateLike, "payPeriodEnd">,
  start: Date | null,
  today: Date = new Date(),
): boolean {
  const end = coercePayPeriodEnd(rebate.payPeriodEnd)
  if (end === null) return false
  if (end > today) return false
  return start === null || end >= start
}

export function sumEarnedRebatesInWindow(
  rebates: readonly EarnedRebateLike[],
  start: Date | null,
  today: Date = new Date(),
): number {
  return rebates.reduce(
    (sum, r) =>
      isRebateEarnedInWindow(r, start, today) ? sum + Number(r.rebateEarned ?? 0) : sum,
    0,
  )
}
