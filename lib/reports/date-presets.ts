export interface ReportDateRange {
  from: string
  to: string
}

function isoLocalDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export const REPORTS_DEFAULT_RANGE_MONTHS = 3

export function reportMonthsRange(
  months: number,
  now: Date = new Date(),
): ReportDateRange {
  const span = Math.max(1, Math.floor(months))
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  from.setMonth(from.getMonth() - span)
  return { from: isoLocalDate(from), to: isoLocalDate(now) }
}

export function reportYearToDateRange(now: Date = new Date()): ReportDateRange {
  return { from: isoLocalDate(new Date(now.getFullYear(), 0, 1)), to: isoLocalDate(now) }
}

export function reportCurrentQuarterRange(now: Date = new Date()): ReportDateRange {
  const q = Math.floor(now.getMonth() / 3)
  const from = new Date(now.getFullYear(), q * 3, 1)
  const to = new Date(now.getFullYear(), q * 3 + 3, 0)
  return { from: isoLocalDate(from), to: isoLocalDate(to) }
}

export function vendorsFromContracts(
  contracts: readonly { vendorId: string; vendorName: string }[],
): { id: string; name: string }[] {
  const byId = new Map<string, string>()
  for (const c of contracts) {
    if (!byId.has(c.vendorId)) byId.set(c.vendorId, c.vendorName)
  }
  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
