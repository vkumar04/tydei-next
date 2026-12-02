import {
  ITEM_NUMBER_ALIASES,
  DESCRIPTION_ALIASES,
  UNIT_PRICE_ALIASES,
  CATEGORY_ALIASES,
} from "@/lib/utils/parse-pricing-file"
import {
  norm,
  overrideIndex,
  type ResolvedMapping,
  type UploadFieldSpec,
} from "@/components/shared/uploads/field-spec"
import { toCSV } from "@/lib/reports/csv-export"
import type { VendorBenchmarkImportInput } from "@/lib/actions/benchmarks"

const BENCHMARK_ITEM_NUMBER_ALIASES = [
  ...ITEM_NUMBER_ALIASES,
  "construct",
  "constructs",
]

const NATIONAL_AVG_ALIASES = [
  "national_avg_price", "nationalavgprice", "nationalavg",
  "national_average", "nationalaverage", "national_average_price",
  "avg_price", "avgprice", "average_price", "averageprice",
  "benchmark_price", "benchmarkprice",
  "national_asp", "nationalasp", "asp", "avg_asp", "average_selling_price",
  ...UNIT_PRICE_ALIASES,
]

const P25_ALIASES = [
  "p25", "percentile25", "percentile_25",
  "25th_percentile", "25thpercentile", "pctl25", "pct25", "25th",
]

const P50_ALIASES = [
  "p50", "percentile50", "percentile_50",
  "50th_percentile", "50thpercentile", "median", "pctl50", "pct50", "50th",
]

const P75_ALIASES = [
  "p75", "percentile75", "percentile_75",
  "75th_percentile", "75thpercentile", "pctl75", "pct75", "75th",
]

const MIN_PRICE_ALIASES = [
  "min_price", "minprice", "min", "low", "low_price", "lowprice", "floor_price",
  "hard_floor", "hardfloor", "floor", "price_floor",
]

const MAX_PRICE_ALIASES = [
  "max_price", "maxprice", "max", "high", "high_price", "highprice", "ceiling_price",
  "hard_ceiling", "hardceiling", "ceiling", "price_ceiling",
]

const CURRENT_PRICE_ALIASES = [
  "current_price", "currentprice", "current_pricing", "currentpricing",
  "current_unit_price", "currentunitprice", "current_cost", "currentcost",
  "today_price", "todaysprice", "existing_price", "existingprice",
  "paid_price", "pricepaid", "current_contract_price",
]

const ANNUAL_UNITS_ALIASES = [
  "trl_12_units", "trl12units", "trl12", "trl_units",
  "trailing_12_units", "trailing12units", "ttm_units", "ttmunits",
  "annual_units", "annualunits", "annual_volume", "annualvolume",
  "units", "unit_volume", "volume", "quantity", "qty",
  "12_month_units", "12monthunits", "usage_units", "usageunits",
]

const SAMPLE_SIZE_ALIASES = [
  "sample_size", "samplesize", "n", "samples",
  "sample_count", "samplecount", "observations",
]

const DATA_DATE_ALIASES = [
  "data_date", "datadate", "as_of", "asof", "as_of_date", "asofdate",
  "date", "effective_date", "effectivedate", "benchmark_date", "benchmarkdate",
]

function withLabelAlias(spec: UploadFieldSpec): UploadFieldSpec {
  const label = norm(spec.label)
  return spec.aliases.some((a) => norm(a) === label)
    ? spec
    : { ...spec, aliases: [...spec.aliases, spec.label] }
}

export const BENCHMARK_UPLOAD_SPECS: UploadFieldSpec[] = (
  [
    { key: "itemNumber", label: "Item number", aliases: BENCHMARK_ITEM_NUMBER_ALIASES, required: true, kind: "text" },
    { key: "description", label: "Description", aliases: DESCRIPTION_ALIASES, kind: "text" },
    { key: "category", label: "Category", aliases: CATEGORY_ALIASES, kind: "text" },
    { key: "currentPrice", label: "Current price (what the facility pays today)", aliases: CURRENT_PRICE_ALIASES, kind: "number" },
    { key: "annualUnits", label: "Annual units (trailing 12 months)", aliases: ANNUAL_UNITS_ALIASES, kind: "number" },
    { key: "nationalAvgPrice", label: "National average price", aliases: NATIONAL_AVG_ALIASES, kind: "number" },
    { key: "percentile25", label: "25th percentile price", aliases: P25_ALIASES, kind: "number" },
    { key: "percentile50", label: "Median price (P50)", aliases: P50_ALIASES, kind: "number" },
    { key: "percentile75", label: "75th percentile price", aliases: P75_ALIASES, kind: "number" },
    { key: "minPrice", label: "Minimum price", aliases: MIN_PRICE_ALIASES, kind: "number" },
    { key: "maxPrice", label: "Maximum price", aliases: MAX_PRICE_ALIASES, kind: "number" },
    { key: "sampleSize", label: "Sample size", aliases: SAMPLE_SIZE_ALIASES, kind: "number" },
    { key: "dataDate", label: "Data date", aliases: DATA_DATE_ALIASES, kind: "date" },
  ] satisfies UploadFieldSpec[]
).map(withLabelAlias)

function findIndex(normHeaders: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const idx = normHeaders.indexOf(norm(alias))
    if (idx >= 0) return idx
  }
  return -1
}

function parseNum(v: string): number | undefined {
  const cleaned = v.replace(/[^0-9.-]/g, "")
  if (!cleaned) return undefined
  const n = parseFloat(cleaned)
  return Number.isFinite(n) ? n : undefined
}

const INT_COLUMN_MAX = 2_147_483_647
const DECIMAL_COLUMN_MAX = 9_999_999_999.99

function parseMoneyBounded(v: string, onDrop: () => void): number | undefined {
  const n = parseNum(v)
  if (n === undefined) return undefined
  if (Math.abs(n) > DECIMAL_COLUMN_MAX) {
    onDrop()
    return undefined
  }
  return n
}

function parseCountBounded(v: string, onDrop: () => void): number | undefined {
  const n = parseNum(v)
  if (n === undefined) return undefined
  const rounded = Math.round(n)
  if (rounded < 0 || rounded > INT_COLUMN_MAX) {
    onDrop()
    return undefined
  }
  return rounded
}

function parseDateISO(v: string): string | undefined {
  const trimmed = v.trim()
  if (!trimmed) return undefined
  const d = new Date(trimmed)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString().slice(0, 10)
}

const COVERAGE_FIELD_KEYS = [
  "category",
  "currentPrice",
  "annualUnits",
  "nationalAvgPrice",
  "percentile25",
  "percentile50",
  "percentile75",
  "minPrice",
  "maxPrice",
  "sampleSize",
] as const

export type BenchmarkCoverageField = (typeof COVERAGE_FIELD_KEYS)[number]

export type BenchmarkFieldCoverage = Record<BenchmarkCoverageField, number>

export interface ParsedBenchmarkRows {
  items: VendorBenchmarkImportInput[]
  droppedNoPrice: number
  withNationalAvg: number
  coverage: BenchmarkFieldCoverage
  outOfRange: number
}

export interface BenchmarkCoverageGap {
  key: BenchmarkCoverageField
  label: string
}

export function benchmarkCoverageGaps(
  coverage: BenchmarkFieldCoverage,
): BenchmarkCoverageGap[] {
  return COVERAGE_FIELD_KEYS.filter((key) => coverage[key] === 0).map((key) => ({
    key,
    label: BENCHMARK_UPLOAD_SPECS.find((s) => s.key === key)?.label ?? key,
  }))
}

export function buildBenchmarkTemplateCsv(): string {
  return toCSV<Record<string, string>>({
    columns: BENCHMARK_UPLOAD_SPECS.map((s) => ({ key: s.key, label: s.label })),
    rows: [],
  })
}

export function mapBenchmarkRows(
  headers: string[],
  rows: Record<string, string>[],
  mappingOverride?: ResolvedMapping,
): ParsedBenchmarkRows {
  const normHeaders = headers.map(norm)

  const idx = (key: string): number =>
    mappingOverride
      ? overrideIndex(headers, mappingOverride, key)
      : findIndex(
          normHeaders,
          BENCHMARK_UPLOAD_SPECS.find((s) => s.key === key)?.aliases ?? [],
        )

  const idxItem = idx("itemNumber")
  const idxDesc = idx("description")
  const idxCat = idx("category")
  const idxCurrent = idx("currentPrice")
  const idxUnits = idx("annualUnits")
  const idxAvg = idx("nationalAvgPrice")
  const idxP25 = idx("percentile25")
  const idxP50 = idx("percentile50")
  const idxP75 = idx("percentile75")
  const idxMin = idx("minPrice")
  const idxMax = idx("maxPrice")
  const idxN = idx("sampleSize")
  const idxDate = idx("dataDate")

  const items: VendorBenchmarkImportInput[] = []
  let droppedNoPrice = 0
  let withNationalAvg = 0
  const coverage: BenchmarkFieldCoverage = {
    category: 0,
    currentPrice: 0,
    annualUnits: 0,
    nationalAvgPrice: 0,
    percentile25: 0,
    percentile50: 0,
    percentile75: 0,
    minPrice: 0,
    maxPrice: 0,
    sampleSize: 0,
  }

  let outOfRange = 0
  const dropped = () => {
    outOfRange++
  }

  for (const row of rows) {
    const get = (idx: number) => (idx >= 0 ? (row[headers[idx]!] ?? "") : "")
    const vendorItemNo = get(idxItem).trim()
    if (!vendorItemNo) continue

    const nationalAvgPrice = parseMoneyBounded(get(idxAvg), dropped)
    const percentile25 = parseMoneyBounded(get(idxP25), dropped)
    const percentile50 = parseMoneyBounded(get(idxP50), dropped)
    const percentile75 = parseMoneyBounded(get(idxP75), dropped)
    const minPrice = parseMoneyBounded(get(idxMin), dropped)
    const maxPrice = parseMoneyBounded(get(idxMax), dropped)
    const currentPrice = parseMoneyBounded(get(idxCurrent), dropped)

    const hasPrice = [
      nationalAvgPrice, percentile25, percentile50,
      percentile75, minPrice, maxPrice, currentPrice,
    ].some((v) => v !== undefined)
    if (!hasPrice) {
      droppedNoPrice++
      continue
    }
    if (nationalAvgPrice !== undefined) withNationalAvg++

    const sampleRaw = parseCountBounded(get(idxN), dropped)
    const unitsRaw = parseCountBounded(get(idxUnits), dropped)
    const description = get(idxDesc).trim()
    const category = get(idxCat).trim()

    if (category) coverage.category++
    if (currentPrice !== undefined) coverage.currentPrice++
    if (unitsRaw !== undefined) coverage.annualUnits++
    if (nationalAvgPrice !== undefined) coverage.nationalAvgPrice++
    if (percentile25 !== undefined) coverage.percentile25++
    if (percentile50 !== undefined) coverage.percentile50++
    if (percentile75 !== undefined) coverage.percentile75++
    if (minPrice !== undefined) coverage.minPrice++
    if (maxPrice !== undefined) coverage.maxPrice++
    if (sampleRaw !== undefined) coverage.sampleSize++

    items.push({
      vendorItemNo,
      description: description || undefined,
      category: category || undefined,
      currentPrice,
      annualUnits: unitsRaw,
      nationalAvgPrice,
      percentile25,
      percentile50,
      percentile75,
      minPrice,
      maxPrice,
      sampleSize: sampleRaw,
      dataDate: parseDateISO(get(idxDate)),
    })
  }

  return { items, droppedNoPrice, withNationalAvg, coverage, outOfRange }
}
