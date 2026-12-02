const DAY_MS = 86_400_000
const WINDOW_DAYS = 364

export interface DatedCaseInput {
  caseNumber: string
  dateOfSurgery: Date
}

export function computeStaleDateShift(
  cases: DatedCaseInput[],
  now: Date,
): Map<string, Date> | null {
  const valid = cases.filter((c) => !Number.isNaN(c.dateOfSurgery.getTime()))
  if (valid.length === 0) return null

  const nowMidnightMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  )
  const maxMs = Math.max(...valid.map((c) => c.dateOfSurgery.getTime()))

  if (maxMs >= nowMidnightMs - WINDOW_DAYS * DAY_MS) return null

  const sorted = [...valid].sort(
    (a, b) =>
      a.dateOfSurgery.getTime() - b.dateOfSurgery.getTime() ||
      a.caseNumber.localeCompare(b.caseNumber),
  )
  const startMs = nowMidnightMs - WINDOW_DAYS * DAY_MS
  const n = sorted.length
  const map = new Map<string, Date>()
  sorted.forEach((c, i) => {
    const dayOffset =
      n > 1 ? Math.round((i * WINDOW_DAYS) / (n - 1)) : WINDOW_DAYS
    map.set(c.caseNumber, new Date(startMs + dayOffset * DAY_MS))
  })
  return map
}
