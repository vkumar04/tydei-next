export interface CSVExportInput<TRow extends Record<string, unknown>> {
  columns: Array<{
    key: keyof TRow & string
    label: string
    format?: (value: TRow[keyof TRow & string], row: TRow) => string
  }>
  rows: TRow[]
}

const PLAIN_NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/

export function formatCsvNumber(value: number): string {
  if (!Number.isFinite(value)) return ""
  const rounded = Math.round(value * 1e6) / 1e6
  return Object.is(rounded, -0) ? "0" : String(rounded)
}

export function escapeCell(value: string): string {
  if (PLAIN_NUMBER.test(value)) return `"${value}"`
  const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${neutralized.replace(/"/g, '""')}"`
}

function defaultFormat(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "number") return formatCsvNumber(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  return String(value)
}

export function toCSV<TRow extends Record<string, unknown>>(
  input: CSVExportInput<TRow>,
): string {
  const headerLine = input.columns.map((c) => escapeCell(c.label)).join(",")

  const dataLines = input.rows.map((row) =>
    input.columns
      .map((col) => {
        const raw = row[col.key]
        const formatted = col.format
          ? col.format(raw as TRow[keyof TRow & string], row)
          : defaultFormat(raw)
        return escapeCell(formatted)
      })
      .join(","),
  )

  return [headerLine, ...dataLines].join("\n")
}

export function buildReportFilename(title: string, date: Date = new Date()): string {
  const safe = title
    .replace(/\s+/g, "_")
    .replace(/[/\\:*?"<>|]/g, "")
    .replace(/^_+|_+$/g, "")
    || "report"
  const iso = date.toISOString().slice(0, 10)
  return `${safe}_${iso}.csv`
}
