import { detectHeaderRowIndex } from "@/lib/utils/tabular/detect-headers"

export class CsvLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CsvLimitError"
  }
}

export interface ParseCsvBoundedOptions {
  maxRows?: number
  maxColumns?: number
}

const DEFAULT_MAX_ROWS = 200_000
const DEFAULT_MAX_COLUMNS = 256

function isBlankSlice(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i)
    if (c !== 32 && (c < 9 || c > 13)) return false
  }
  return true
}

function countFields(text: string, start: number, end: number): number {
  let fields = 1
  let inQuotes = false
  for (let i = start; i < end; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') i++
      else inQuotes = !inQuotes
    } else if (ch === "," && !inQuotes) {
      fields++
    }
  }
  return fields
}

function splitRow(line: string): string[] {
  const out: string[] = []
  let cur = ""
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur)
      cur = ""
    } else {
      cur += ch
    }
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

interface LineSpan {
  start: number
  end: number
}

function scanLines(
  text: string,
  maxRows: number,
  maxColumns: number,
  headerLines: 0 | 1,
): LineSpan[] {
  const spans: LineSpan[] = []
  let pos = 0
  const len = text.length

  while (pos <= len) {
    let nl = text.indexOf("\n", pos)
    if (nl === -1) nl = len
    let end = nl
    if (end > pos && text.charCodeAt(end - 1) === 13) end--

    if (!isBlankSlice(text, pos, end)) {
      if (spans.length - headerLines >= maxRows) {
        throw new CsvLimitError(
          `CSV has more than ${maxRows.toLocaleString()} rows; max is ${maxRows.toLocaleString()}. Split it into smaller files.`,
        )
      }
      const fields = countFields(text, pos, end)
      if (fields > maxColumns) {
        const where = spans.length === 0 ? "header" : `row ${spans.length}`
        throw new CsvLimitError(
          `CSV ${where} has ${fields.toLocaleString()} fields; max is ${maxColumns.toLocaleString()}. This does not look like a tabular export.`,
        )
      }
      spans.push({ start: pos, end })
    }

    if (nl === len) break
    pos = nl + 1
  }
  return spans
}

export function parseCsvTextToMatrixBounded(
  text: string,
  options: ParseCsvBoundedOptions = {},
): string[][] {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS
  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS

  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const body = offset === 0 ? text : text.slice(offset)

  const spans = scanLines(body, maxRows, maxColumns, 0)
  return spans.map((s) => splitRow(body.slice(s.start, s.end)))
}

export function parseCsvTextBounded(
  text: string,
  options: ParseCsvBoundedOptions = {},
): { headers: string[]; rows: Record<string, string>[] } {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS
  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS

  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const body = offset === 0 ? text : text.slice(offset)

  const spans = scanLines(body, maxRows, maxColumns, 1)
  if (spans.length === 0) return { headers: [], rows: [] }

  const head = spans.slice(0, 15).map((s) => splitRow(body.slice(s.start, s.end)))
  const headerIndex = detectHeaderRowIndex(head)
  const headers = head[headerIndex] ?? []
  const rows: Record<string, string>[] = []
  for (let i = headerIndex + 1; i < spans.length; i++) {
    const cells = splitRow(body.slice(spans[i].start, spans[i].end))
    const row: Record<string, string> = Object.create(null)
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = cells[j] ?? ""
    }
    rows.push(row)
  }
  return { headers, rows }
}

export function parseCsvTextToMatrixQuoted(
  text: string,
  options: ParseCsvBoundedOptions = {},
): string[][] {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS
  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

  const rows: string[][] = []
  let row: string[] = []
  let cur = ""
  let inQuotes = false

  const pushField = (): void => {
    row.push(cur.trim())
    cur = ""
    if (row.length > maxColumns) {
      throw new CsvLimitError(
        `CSV row ${rows.length + 1} has more than ${maxColumns.toLocaleString()} fields. This does not look like a tabular export.`,
      )
    }
  }
  const pushRow = (): void => {
    pushField()
    if (row.some((c) => c !== "")) {
      if (rows.length >= maxRows) {
        throw new CsvLimitError(
          `CSV has more than ${maxRows.toLocaleString()} rows; max is ${maxRows.toLocaleString()}. Split it into smaller files.`,
        )
      }
      rows.push(row)
    }
    row = []
  }

  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (inQuotes) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"' && cur.trim() === "") {
      cur = ""
      inQuotes = true
    } else if (ch === ",") {
      pushField()
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++
      pushRow()
    } else {
      cur += ch
    }
  }
  if (inQuotes) {
    throw new CsvLimitError(
      `CSV has a quoted field that is never closed (it starts on row ${rows.length + 1}). Check the file's quotes and upload it again.`,
    )
  }
  if (cur !== "" || row.length > 0) pushRow()
  return rows
}
