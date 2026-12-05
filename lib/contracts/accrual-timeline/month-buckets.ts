import type { Prisma } from "@/lib/generated/prisma/client"
import type { MonthlySpend } from "@/lib/contracts/accrual"
import type { buildCategoryWhereClause } from "@/lib/contracts/cog-category-filter"

export function buildMonthlySpendSeriesFromCogRows(
  rows: ReadonlyArray<{
    transactionDate: Date | null
    extendedPrice: Prisma.Decimal | number | null
    category?: string | null
  }>,
  categoryFilter: ReturnType<typeof buildCategoryWhereClause>,
  rangeStart: Date,
  rangeEnd: Date,
): MonthlySpend[] {
  const categoryIn = categoryFilter.category?.in ?? null
  const categorySet = categoryIn ? new Set(categoryIn) : null

  const byMonth = new Map<string, number>()
  for (const r of rows) {
    const d = r.transactionDate
    if (!d) continue
    if (categorySet && !categorySet.has(r.category ?? "")) continue
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
    byMonth.set(key, (byMonth.get(key) ?? 0) + Number(r.extendedPrice))
  }

  const series: MonthlySpend[] = []
  const cursor = new Date(
    Date.UTC(rangeStart.getUTCFullYear(), rangeStart.getUTCMonth(), 1),
  )
  const lastMonth = new Date(
    Date.UTC(rangeEnd.getUTCFullYear(), rangeEnd.getUTCMonth(), 1),
  )
  while (cursor <= lastMonth) {
    const key = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`
    series.push({ month: key, spend: byMonth.get(key) ?? 0 })
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return series
}

export function periodKeyForEval(
  month: string,
  evalPeriod: "monthly" | "quarterly" | "semi_annual" | "annual" | "lifetime",
): string {
  const [y, m] = month.split("-").map((n) => Number(n))
  if (evalPeriod === "monthly") return month
  if (evalPeriod === "quarterly") {
    const q = Math.floor((m - 1) / 3) + 1
    return `${y}-Q${q}`
  }
  if (evalPeriod === "semi_annual") {
    const h = m <= 6 ? 1 : 2
    return `${y}-H${h}`
  }
  if (evalPeriod === "annual") return `${y}`
  return "lifetime"
}

const EVAL_PERIOD_MONTHS: Record<"quarterly" | "semi_annual" | "annual", number> = {
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]

function monthLabel(index: number): string {
  const y = Math.floor(index / 12)
  return `${MONTH_NAMES[index - y * 12]} ${y}`
}

export function evaluationAnchorMonth(
  evalPeriod: "monthly" | "quarterly" | "semi_annual" | "annual" | "lifetime",
  anchors: ReadonlyArray<Date>,
): number | null {
  if (evalPeriod === "monthly" || evalPeriod === "lifetime") return null
  if (anchors.length === 0) return null
  const width = EVAL_PERIOD_MONTHS[evalPeriod]
  const indexes = anchors.map((d) => d.getUTCFullYear() * 12 + d.getUTCMonth())
  const phase = ((indexes[0] % width) + width) % width
  if (indexes.some((i) => ((i % width) + width) % width !== phase)) return null
  if (phase === 0) return null
  return Math.min(...indexes)
}

export function anchoredPeriodKeyForEval(
  month: string,
  evalPeriod: "monthly" | "quarterly" | "semi_annual" | "annual" | "lifetime",
  anchorMonth: number | null,
): string {
  if (
    anchorMonth === null ||
    evalPeriod === "monthly" ||
    evalPeriod === "lifetime"
  ) {
    return periodKeyForEval(month, evalPeriod)
  }
  const width = EVAL_PERIOD_MONTHS[evalPeriod]
  const [y, m] = month.split("-").map((n) => Number(n))
  const index = y * 12 + (m - 1)
  const start = anchorMonth + Math.floor((index - anchorMonth) / width) * width
  return `${monthLabel(start)} – ${monthLabel(start + width - 1)}`
}

export function monthKeyToDate(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month - 1, 1))
}

export function monthKeyEndOfMonth(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month, 0))
}
