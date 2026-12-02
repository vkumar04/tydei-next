const DAY_MS = 86_400_000
const WINDOW_DAYS = 365

export function staleCaseDateWarning(dates: Date[], now: Date): string | null {
  const valid = dates.filter((d) => !Number.isNaN(d.getTime()))
  if (valid.length === 0) return null
  const cutoffMs =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
    WINDOW_DAYS * DAY_MS
  const stale = valid.filter((d) => d.getTime() < cutoffMs)
  if (stale.length === 0) return null
  const oldest = new Date(stale.reduce((min, d) => Math.min(min, d.getTime()), Infinity))
  return (
    `${stale.length} of ${dates.length} cases are dated more than 12 months ago ` +
    `(oldest ${oldest.toISOString().slice(0, 10)}). Their dates were kept; ` +
    "contract-term pricing and trailing-12-month views use the real dates."
  )
}
