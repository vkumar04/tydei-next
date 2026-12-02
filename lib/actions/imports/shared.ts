import { detectHeaderRowIndex } from "@/lib/utils/tabular/detect-headers"
import { parseXlsxMatrixBounded } from "@/lib/xlsx/parse-xlsx-bounded"
import { parseCsvTextBounded } from "@/lib/csv/parse-csv-bounded"
import { resolveVendorId } from "@/lib/vendors/resolve"
import { JevNotConfiguredError, mapColumnsWithJev } from "@/lib/ai/jev-column-mapping"
import type { RichContractExtractData } from "@/lib/ai/schemas"
import type {
  ContractType,
  PerformancePeriod,
  RebateType,
  TermType,
} from "@/lib/generated/prisma/client"

export type TargetField = { key: string; label: string; required: boolean }

export { redactPhiSampleValues } from "@/lib/ai/phi-redaction"

export async function mapColumnsWithAI(
  sourceHeaders: string[],
  targetFields: TargetField[],
  sampleRows: Record<string, string>[],
): Promise<Record<string, string>> {
  try {
    return await mapColumnsWithJev(sourceHeaders, targetFields, sampleRows)
  } catch (err) {
    if (err instanceof JevNotConfiguredError) {
      console.warn("[mapColumnsWithAI] TYPESAFE_API_KEY unset, using local match")
    } else {
      console.error("[mapColumnsWithAI] Jev failed, falling back to local match:", err)
    }
    return localFallbackMap(sourceHeaders, targetFields)
  }
}

const NORM = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

function scoreHeaderAgainstField(
  normalizedHeader: string,
  normalizedKey: string,
  normalizedLabel: string,
  labelTokens: string[],
): number {
  if (normalizedHeader === normalizedKey) return 3
  if (normalizedHeader === normalizedLabel) return 3
  if (
    normalizedHeader.length >= 3 &&
    (normalizedLabel.includes(normalizedHeader) ||
      normalizedHeader.includes(normalizedLabel))
  ) {
    return 2
  }
  if (
    normalizedKey.length >= 3 &&
    (normalizedHeader.includes(normalizedKey) ||
      normalizedKey.includes(normalizedHeader))
  ) {
    return 1
  }
  for (const token of labelTokens) {
    if (token.length >= 4 && normalizedHeader.includes(token)) return 1
  }
  return 0
}

export function localFallbackMap(
  headers: string[],
  targetFields: TargetField[],
): Record<string, string> {
  interface Candidate {
    fieldKey: string
    header: string
    score: number
    fieldOrder: number
  }
  const candidates: Candidate[] = []
  for (let i = 0; i < targetFields.length; i++) {
    const field = targetFields[i]
    const k = NORM(field.key)
    const l = NORM(field.label)
    const labelTokens = field.label
      .split(/[^A-Za-z0-9]+/)
      .map((t) => t.toLowerCase())
      .filter((t) => t.length >= 4)
    for (const header of headers) {
      const n = NORM(header)
      const score = scoreHeaderAgainstField(n, k, l, labelTokens)
      if (score > 0) {
        candidates.push({ fieldKey: field.key, header, score, fieldOrder: i })
      }
    }
  }
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.fieldOrder - b.fieldOrder
  })

  const mapping: Record<string, string> = {}
  const usedHeaders = new Set<string>()
  for (const c of candidates) {
    if (mapping[c.fieldKey]) continue
    if (usedHeaders.has(c.header)) continue
    mapping[c.fieldKey] = c.header
    usedHeaders.add(c.header)
  }
  return mapping
}

export function get(
  row: Record<string, string>,
  mapping: Record<string, string>,
  key: string,
): string {
  const col = mapping[key]
  if (!col) return ""
  return (row[col] ?? "").trim()
}

export function parseCSV(text: string): Record<string, string>[] {
  return parseCsvTextBounded(text).rows
}

export async function parseXlsxBufferToRows(
  buffer: Buffer,
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const matrix = await parseXlsxMatrixBounded(buffer, excelCellToString)
  if (matrix.length === 0) return { headers: [], rows: [] }

  const headerRowIndex = detectHeaderRowIndex(matrix)
  const headers = (matrix[headerRowIndex] ?? []).map((h) => h.trim())

  const STOP_AFTER_SPARSE_RUN = 200
  let sparseRun = 0
  const rows: Record<string, string>[] = []
  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const cells = matrix[r] ?? []
    const record: Record<string, string> = {}
    let nonEmpty = 0
    headers.forEach((header, index) => {
      if (!header) return
      const v = cells[index] ?? ""
      if (v.trim() !== "") nonEmpty++
      record[header] = v
    })
    if (nonEmpty < 2) {
      sparseRun++
      if (sparseRun >= STOP_AFTER_SPARSE_RUN) break
      if (nonEmpty === 0) continue
      rows.push(record)
      continue
    }
    sparseRun = 0
    rows.push(record)
  }
  while (rows.length > 0) {
    const last = rows[rows.length - 1]
    const nonEmpty = Object.values(last).filter(
      (v) => v.trim() !== "",
    ).length
    if (nonEmpty < 2) rows.pop()
    else break
  }
  return { headers, rows }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function excelCellToString(value: any): string {
  if (value == null) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean")
    return String(value)
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) {
      return value.richText
        .map((r: { text?: unknown }) => (r?.text != null ? String(r.text) : ""))
        .join("")
    }
    if ("result" in value) return excelCellToString(value.result)
    if ("text" in value) return excelCellToString(value.text)
    if ("hyperlink" in value) return String(value.hyperlink)
    if ("error" in value) return ""
  }
  return String(value)
}

export function parseMoney(raw: string | undefined): number {
  if (!raw) return 0
  let cleaned = raw.replace(/[$,\s]/g, "")
  let negative = false
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true
    cleaned = cleaned.slice(1, -1)
  }
  cleaned = cleaned.replace(/[()]/g, "")
  if (!cleaned || cleaned === "-") return 0
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return 0
  return negative ? -n : n
}

export function parseDate(raw: string | undefined): Date | null {
  if (!raw) return null
  const cleaned = raw.trim().split(" ")[0]
  if (!cleaned || cleaned === "-") return null
  const usMatch = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (usMatch) {
    const [, m, d, y] = usMatch
    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  }
  const isoMatch = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (isoMatch) {
    const [, y, m, d] = isoMatch
    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  }
  const direct = new Date(cleaned)
  return Number.isNaN(direct.getTime()) ? null : direct
}

export function toSafeDate(
  input: string | null | undefined,
  fallback: Date,
): Date {
  if (!input) return fallback
  const d = new Date(input)
  return Number.isNaN(d.getTime()) ? fallback : d
}

export async function findOrCreateVendorByName(
  name: string | null | undefined,
  opts?: { facilityId?: string },
): Promise<string> {
  const id = await resolveVendorId(name, { facilityId: opts?.facilityId })
  return id!
}

export function toContractType(
  v: RichContractExtractData["contractType"],
): ContractType {
  const allowed: ContractType[] = [
    "usage",
    "capital",
    "service",
    "tie_in",
    "grouped",
    "pricing_only",
  ]
  return allowed.includes(v as ContractType) ? (v as ContractType) : "usage"
}

export function toPerfPeriod(
  v: string | null | undefined,
): PerformancePeriod | null {
  if (!v) return null
  const allowed: PerformancePeriod[] = [
    "monthly",
    "quarterly",
    "semi_annual",
    "annual",
  ]
  return allowed.includes(v as PerformancePeriod)
    ? (v as PerformancePeriod)
    : null
}

export function toTermType(v: string | null | undefined): TermType {
  if (!v) return "spend_rebate"
  const allowed: TermType[] = [
    "spend_rebate",
    "volume_rebate",
    "price_reduction",
    "po_rebate",
    "carve_out",
    "market_share",
    "market_share_price_reduction",
    "capitated_price_reduction",
    "capitated_pricing_rebate",
    "payment_rebate",
    "compliance_rebate",
    "fixed_fee",
    "locked_pricing",
    "rebate_per_use",
  ]
  return allowed.includes(v as TermType) ? (v as TermType) : "spend_rebate"
}

export function toRebateType(v: string | null | undefined): RebateType {
  if (!v) return "percent_of_spend"
  const allowed: RebateType[] = [
    "percent_of_spend",
    "fixed_rebate",
    "fixed_rebate_per_unit",
    "per_procedure_rebate",
  ]
  return allowed.includes(v as RebateType)
    ? (v as RebateType)
    : "percent_of_spend"
}
