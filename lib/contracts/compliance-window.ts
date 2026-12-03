const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export type ComplianceWindow =
  | { ok: true; from: Date; to: Date }
  | { ok: false; error: string }

function parseDay(value: string, endOfDay: boolean): Date | null {
  const trimmed = value.trim()
  const iso = ISO_DATE.test(trimmed)
    ? `${trimmed}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
    : trimmed
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

export function parseComplianceWindow(
  fromDate: string,
  toDate: string,
): ComplianceWindow {
  const from = parseDay(fromDate, false)
  const to = parseDay(toDate, true)
  if (!from || !to) {
    return { ok: false, error: "Enter a valid start and end date." }
  }
  if (from.getTime() > to.getTime()) {
    return { ok: false, error: "The start date must be on or before the end date." }
  }
  return { ok: true, from, to }
}
