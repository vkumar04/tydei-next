const DAY_MS = 86_400_000
const MAX_WINDOWS = 1_000

export interface AccrualWindow {
  periodStart: Date
  periodEnd: Date
  coverage: number
  isStub: boolean
}

export interface AccrualWindowGrid {
  start: Date
  end: Date
  finalEnd: Date | null
  closed: boolean
  windows: AccrualWindow[]
  openTail: AccrualWindow | null
}

export function evaluationWidthMonths(
  evaluationPeriod: string | null | undefined,
): number {
  switch (evaluationPeriod) {
    case "monthly":
      return 1
    case "quarterly":
      return 3
    case "semi_annual":
      return 6
    default:
      return 12
  }
}

export function endOfDayUTC(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999),
  )
}

export function accrualWindowEnd(
  expirationDate: Date,
  asOf: Date = new Date(),
): Date {
  return new Date(Math.min(asOf.getTime(), endOfDayUTC(expirationDate).getTime()))
}

export function addMonthsUTC(d: Date, months: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
}

export function monthsSpanned(start: Date, end: Date): number {
  return Math.max(
    1,
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      (end.getUTCMonth() - start.getUTCMonth()) +
      1,
  )
}

function wholeDays(fromMs: number, toExclusiveMs: number): number {
  return Math.max(0, Math.round((toExclusiveMs - fromMs) / DAY_MS))
}

export function buildWindowGrid(input: {
  start: Date
  finalEnd: Date | null
  asOf: Date
  evaluationPeriod: string | null | undefined
}): AccrualWindowGrid | null {
  const { start, finalEnd, asOf } = input
  const end = new Date(
    Math.min(asOf.getTime(), finalEnd ? finalEnd.getTime() : Infinity),
  )
  if (end.getTime() <= start.getTime()) return null
  const closed = finalEnd !== null && asOf.getTime() >= finalEnd.getTime()
  const anchor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
  const windows: AccrualWindow[] = []

  if (input.evaluationPeriod === "lifetime") {
    if (closed && finalEnd) {
      windows.push({ periodStart: anchor, periodEnd: finalEnd, coverage: 1, isStub: false })
      return { start, end, finalEnd, closed, windows, openTail: null }
    }
    return {
      start,
      end,
      finalEnd,
      closed,
      windows,
      openTail: { periodStart: anchor, periodEnd: finalEnd ?? end, coverage: 1, isStub: false },
    }
  }

  const width = evaluationWidthMonths(input.evaluationPeriod)
  let openTail: AccrualWindow | null = null
  let cursor = anchor
  const coverageOf = (from: Date, toExclusiveMs: number, next: Date): number => {
    const coveredFrom = Math.max(from.getTime(), start.getTime())
    const covered = wholeDays(coveredFrom, toExclusiveMs)
    const full = wholeDays(from.getTime(), next.getTime())
    return full > 0 ? Math.min(1, covered / full) : 1
  }
  for (let i = 0; i < MAX_WINDOWS; i++) {
    const next = addMonthsUTC(cursor, width)
    const naturalEnd = new Date(next.getTime() - 1)
    if (naturalEnd.getTime() <= end.getTime()) {
      windows.push({
        periodStart: cursor,
        periodEnd: naturalEnd,
        coverage: coverageOf(cursor, next.getTime(), next),
        isStub: false,
      })
      cursor = next
      continue
    }
    if (closed && finalEnd) {
      if (cursor.getTime() <= finalEnd.getTime()) {
        windows.push({
          periodStart: cursor,
          periodEnd: finalEnd,
          coverage: coverageOf(cursor, finalEnd.getTime() + 1, next),
          isStub: true,
        })
      }
      break
    }
    openTail = {
      periodStart: cursor,
      periodEnd: naturalEnd,
      coverage: coverageOf(cursor, next.getTime(), next),
      isStub: false,
    }
    break
  }
  return { start, end, finalEnd, closed, windows, openTail }
}

export function buildAccrualWindows(input: {
  contractEffectiveDate: Date
  contractExpirationDate: Date | null
  effectiveStart?: Date | null
  effectiveEnd?: Date | null
  evaluationPeriod: string | null | undefined
  asOf?: Date
}): AccrualWindowGrid | null {
  const start = new Date(
    Math.max(
      input.contractEffectiveDate.getTime(),
      input.effectiveStart?.getTime() ?? -Infinity,
    ),
  )
  const finalEndMs = Math.min(
    input.contractExpirationDate ? endOfDayUTC(input.contractExpirationDate).getTime() : Infinity,
    input.effectiveEnd ? endOfDayUTC(input.effectiveEnd).getTime() : Infinity,
  )
  return buildWindowGrid({
    start,
    finalEnd: Number.isFinite(finalEndMs) ? new Date(finalEndMs) : null,
    asOf: input.asOf ?? new Date(),
    evaluationPeriod: input.evaluationPeriod,
  })
}

export function prorateThresholds<T extends { thresholdMin: number; thresholdMax: number | null }>(
  tiers: readonly T[],
  coverage: number,
): T[] {
  if (coverage >= 1) return [...tiers]
  return tiers.map((t) => ({
    ...t,
    thresholdMin: t.thresholdMin * coverage,
    thresholdMax: t.thresholdMax === null ? null : t.thresholdMax * coverage,
  }))
}

export function stubWindowNote(w: AccrualWindow): string {
  if (!w.isStub) return ""
  return ` · stub to ${w.periodEnd.toISOString().slice(0, 10)} (coverage ${w.coverage.toFixed(4)})`
}
