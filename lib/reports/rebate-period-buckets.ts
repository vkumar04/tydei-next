import {
  sumCollectedOnRebatesEarnedInWindow,
  sumCollectedRebatesInWindow,
  type CollectedRebateLike,
} from "@/lib/contracts/rebate-collected-filter"
import {
  sumEarnedRebatesInWindow,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"

export interface RebatePeriodWindow {
  periodStart: Date | string
  periodEnd: Date | string
}

export interface PeriodRebateBucket {
  rebateEarned: number
  rebateCollected: number
}

export type BucketableRebate = EarnedRebateLike & CollectedRebateLike

export type CollectedBucketBasis = "collection_date" | "earned_period"

const DAY_MS = 86_400_000

function toDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

function endOfUtcDay(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + DAY_MS - 1,
  )
}

interface ResolvedWindow {
  start: Date
  end: Date
}

function windowIndexFor(date: Date | null, windows: ResolvedWindow[]): number {
  if (date === null) return -1
  return windows.findIndex((w) => date >= w.start && date <= w.end)
}

export function bucketRebatesByPeriod(
  rebates: readonly BucketableRebate[],
  periods: readonly RebatePeriodWindow[],
  asOf: Date = new Date(),
  collectedBasis: CollectedBucketBasis = "collection_date",
): PeriodRebateBucket[] {
  const windows: ResolvedWindow[] = periods.map((p) => {
    const start = toDate(p.periodStart) ?? new Date(Number.NaN)
    const rawEnd = toDate(p.periodEnd)
    return { start, end: rawEnd ? endOfUtcDay(rawEnd) : new Date(Number.NaN) }
  })

  const earnedGroups: BucketableRebate[][] = windows.map(() => [])
  const collectedGroups: BucketableRebate[][] = windows.map(() => [])
  for (const r of rebates) {
    const earnedIdx = windowIndexFor(toDate(r.payPeriodEnd), windows)
    if (earnedIdx >= 0) earnedGroups[earnedIdx].push(r)
    const collectedIdx = windowIndexFor(toDate(r.collectionDate), windows)
    if (collectedIdx >= 0) collectedGroups[collectedIdx].push(r)
  }

  return windows.map((w, i) => {
    const earnedCutoff = w.end < asOf ? w.end : asOf
    return {
      rebateEarned: sumEarnedRebatesInWindow(earnedGroups[i], w.start, earnedCutoff),
      rebateCollected:
        collectedBasis === "earned_period"
          ? sumCollectedOnRebatesEarnedInWindow(earnedGroups[i], w.start, earnedCutoff)
          : sumCollectedRebatesInWindow(collectedGroups[i], w.start, w.end),
    }
  })
}

export function withBucketedRebates<P extends RebatePeriodWindow>(
  periods: readonly P[],
  rebates: readonly BucketableRebate[],
  asOf: Date = new Date(),
  collectedBasis: CollectedBucketBasis = "collection_date",
): Array<P & PeriodRebateBucket> {
  const buckets = bucketRebatesByPeriod(rebates, periods, asOf, collectedBasis)
  return periods.map((p, i) => ({ ...p, ...buckets[i] }))
}

export function reportAsOf(windowEnd: Date | null, now: Date = new Date()): Date {
  return windowEnd !== null && windowEnd < now ? windowEnd : now
}
