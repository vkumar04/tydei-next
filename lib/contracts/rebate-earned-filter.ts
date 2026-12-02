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

export function sumEarnedRebatesInWindow(
  rebates: readonly EarnedRebateLike[],
  start: Date | null,
  today: Date = new Date(),
): number {
  return rebates.reduce((sum, r) => {
    const end = coercePayPeriodEnd(r.payPeriodEnd)
    if (end === null) return sum
    if (end > today) return sum
    if (start !== null && end < start) return sum
    return sum + Number(r.rebateEarned ?? 0)
  }, 0)
}
