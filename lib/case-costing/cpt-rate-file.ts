import {
  DESCRIPTION_ALIASES,
  UNIT_PRICE_ALIASES,
} from "@/lib/utils/parse-pricing-file"
import type { IncomingPayorCptRate } from "./payor-cpt-rates-merge"

export const CPT_CODE_ALIASES = [
  "cpt",
  "cptcode",
  "cpt_code",
  "cpthcpcs",
  "hcpcs",
  "hcpcscode",
  "procedurecode",
  "proccode",
  "code",
]

export const CPT_RATE_ALIASES = [
  "rate",
  "contractrate",
  "reimbursement",
  "reimbursementrate",
  "reimbursementamount",
  "allowed",
  "allowedamount",
  "allowable",
  "payment",
  "paymentrate",
  "paymentamount",
  "fee",
  "feeschedule",
  "amount",
  ...UNIT_PRICE_ALIASES,
]

export const CPT_DESCRIPTION_ALIASES = [
  ...DESCRIPTION_ALIASES,
  "procedure",
  "proceduredescription",
  "proceduredesc",
  "cptdescription",
]

export const CPT_EFFECTIVE_DATE_ALIASES = [
  "effectivedate",
  "effective",
  "effectivefrom",
  "ratestartdate",
  "startdate",
  "effdate",
]

export const MAX_CPT_RATE_ROWS = 5000
export const MAX_CPT_RATE_FILE_BYTES = 5 * 1024 * 1024
export const MAX_CPT_RATE = 1_000_000
const HEADER_SCAN_ROWS = 15
const MAX_SKIPPED_EXAMPLES = 25

export interface CptRateColumns {
  cptCode: string
  rate: string
  description: string | null
  effectiveDate: string | null
}

export interface SkippedCptRateRow {
  line: number
  reason: string
}

export interface ParsedCptRateFile {
  columns: CptRateColumns
  rates: IncomingPayorCptRate[]
  skippedCount: number
  skipped: SkippedCptRateRow[]
  duplicateKeysInFile: number
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

function findColumn(normHeaders: string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = normHeaders.indexOf(norm(alias))
    if (idx >= 0) return idx
  }
  return -1
}

interface ResolvedHeader {
  row: number
  cpt: number
  rate: number
  description: number
  effectiveDate: number
}

function resolveHeader(matrix: string[][]): ResolvedHeader | null {
  const limit = Math.min(matrix.length, HEADER_SCAN_ROWS)
  for (let r = 0; r < limit; r++) {
    const normHeaders = (matrix[r] ?? []).map((h) => norm(h ?? ""))
    const cpt = findColumn(normHeaders, CPT_CODE_ALIASES)
    if (cpt < 0) continue
    const rateHeaders = normHeaders.map((h, i) => (i === cpt ? "" : h))
    const rate = findColumn(rateHeaders, CPT_RATE_ALIASES)
    if (rate < 0) continue
    const taken = new Set([cpt, rate])
    const free = (i: number) => (i >= 0 && !taken.has(i) ? i : -1)
    const description = free(findColumn(normHeaders, CPT_DESCRIPTION_ALIASES))
    if (description >= 0) taken.add(description)
    const effectiveDate = free(findColumn(normHeaders, CPT_EFFECTIVE_DATE_ALIASES))
    return { row: r, cpt, rate, description, effectiveDate }
  }
  return null
}

const US_AMOUNT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^\.\d+$/

export function parseCptRateAmount(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed || !/\d/.test(trimmed) || trimmed.includes("%")) return null
  if (/^\(.*\)$/.test(trimmed) || trimmed.startsWith("-")) return null
  const cleaned = trimmed.replace(/^\$\s*/, "").replace(/\s/g, "")
  if (!US_AMOUNT.test(cleaned)) return null
  const n = Number(cleaned.replace(/,/g, ""))
  if (!Number.isFinite(n) || n < 0 || n > MAX_CPT_RATE) return null
  return n
}

export function cptRateAmountProblem(raw: string): string {
  const trimmed = raw.trim()
  if (/\d,\d{1,2}$/.test(trimmed) || /\d\.\d{3},/.test(trimmed)) {
    return "Rate uses a decimal comma; write it like 1,234.56"
  }
  if (/,/.test(trimmed)) return "Rate has unrecognised digit grouping; write it like 1,234.56"
  return "Rate is missing or not a dollar amount"
}

const CPT_CODE_SHAPE = /^(?:\d{5}|\d{4}[A-Z]|[A-Z]\d{4})(?:[-\s]?[A-Z0-9]{2})?$/i

export function normalizeCptCode(raw: string): string | null {
  const trimmed = raw.trim()
  const padded = /^\d{1,4}$/.test(trimmed) ? trimmed.padStart(5, "0") : trimmed
  return CPT_CODE_SHAPE.test(padded) ? padded.toUpperCase() : null
}

const pad = (n: number) => String(n).padStart(2, "0")

function dayKey(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d))
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null
  }
  return `${y}-${pad(m)}-${pad(d)}`
}

export function parseCptRateDate(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)
  if (iso) return dayKey(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const us = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (us) return dayKey(Number(us[3]), Number(us[1]), Number(us[2]))
  const serial = trimmed.match(/^(\d{5})(?:\.\d+)?$/)
  if (serial) {
    const date = new Date(Date.UTC(1899, 11, 30) + Number(serial[1]) * 86_400_000)
    return dayKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
  }
  return null
}

export function parseCptRateMatrix(matrix: string[][]): ParsedCptRateFile {
  const header = resolveHeader(matrix)
  if (!header) {
    throw new Error(
      "Could not find a CPT code column and a rate column in the first rows of the file. Name them, for example, \"CPT Code\" and \"Rate\".",
    )
  }
  const headerCells = matrix[header.row] ?? []
  const label = (i: number) => (i >= 0 ? (headerCells[i] ?? "").trim() : null)
  const columns: CptRateColumns = {
    cptCode: label(header.cpt) ?? "",
    rate: label(header.rate) ?? "",
    description: label(header.description),
    effectiveDate: label(header.effectiveDate),
  }

  const rates: IncomingPayorCptRate[] = []
  const skipped: SkippedCptRateRow[] = []
  let skippedCount = 0
  const seenKeys = new Set<string>()
  let duplicateKeysInFile = 0
  const skip = (line: number, reason: string) => {
    skippedCount++
    if (skipped.length < MAX_SKIPPED_EXAMPLES) skipped.push({ line, reason })
  }

  for (let r = header.row + 1; r < matrix.length; r++) {
    const cells = matrix[r] ?? []
    const line = r + 1
    if (cells.every((c) => (c ?? "").trim() === "")) continue
    const rawCode = (cells[header.cpt] ?? "").trim()
    if (!rawCode) {
      skip(line, "No CPT code")
      continue
    }
    const cptCode = normalizeCptCode(rawCode)
    if (!cptCode) {
      skip(line, "Not a CPT/HCPCS code (5 digits, 4 digits and a letter, or a letter and 4 digits; optional 2-character modifier)")
      continue
    }
    const rawRate = cells[header.rate] ?? ""
    const rate = parseCptRateAmount(rawRate)
    if (rate === null) {
      skip(line, cptRateAmountProblem(rawRate))
      continue
    }
    let effectiveDate: string | undefined
    if (header.effectiveDate >= 0) {
      const rawDate = (cells[header.effectiveDate] ?? "").trim()
      if (rawDate) {
        const parsed = parseCptRateDate(rawDate)
        if (!parsed) {
          skip(line, "Effective date is not a valid date")
          continue
        }
        effectiveDate = parsed
      }
    }
    const description =
      header.description >= 0
        ? (cells[header.description] ?? "").replace(/\s+/g, " ").trim().slice(0, 500)
        : ""
    const key = `${cptCode}|${effectiveDate ?? ""}`
    if (seenKeys.has(key)) duplicateKeysInFile++
    seenKeys.add(key)
    rates.push({
      cptCode,
      rate,
      ...(description && { description }),
      ...(effectiveDate && { effectiveDate }),
    })
  }

  if (rates.length > MAX_CPT_RATE_ROWS) {
    throw new Error(
      `The file has ${rates.length.toLocaleString()} rates; import at most ${MAX_CPT_RATE_ROWS.toLocaleString()} at a time.`,
    )
  }

  return { columns, rates, skippedCount, skipped, duplicateKeysInFile }
}
