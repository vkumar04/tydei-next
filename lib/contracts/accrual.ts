import {
  calculateCumulative,
  calculateMarginal,
  type TierLike,
  type RebateMethodName,
} from "@/lib/rebates/calculate"
import { calculateRebate } from "@/lib/rebates/engine"
import {
  buildWindowGrid,
  monthsSpanned,
  type AccrualWindow,
} from "@/lib/contracts/recompute/accrual-windows"
import type {
  RebateTier,
  SpendRebateConfig,
  TierMethod,
} from "@/lib/rebates/engine/types"

function engine(method: RebateMethodName) {
  return method === "marginal" ? calculateMarginal : calculateCumulative
}

function toSpendRebateConfig(
  tiers: TierLike[],
  method: RebateMethodName,
): SpendRebateConfig {
  const engineMethod: TierMethod = method === "marginal" ? "MARGINAL" : "CUMULATIVE"
  const rebateTiers: RebateTier[] = tiers.map((t) => ({
    tierNumber: t.tierNumber,
    tierName: t.tierName ?? null,
    thresholdMin: Number(t.spendMin),
    thresholdMax:
      t.spendMax === null || t.spendMax === undefined
        ? null
        : Number(t.spendMax),
    rebateValue: Number(t.rebateValue),
    fixedRebateAmount:
      t.fixedRebateAmount === null || t.fixedRebateAmount === undefined
        ? null
        : Number(t.fixedRebateAmount),
  }))
  return {
    type: "SPEND_REBATE",
    method: engineMethod,
    boundaryRule: "EXCLUSIVE",
    tiers: rebateTiers,
    spendBasis: "ALL_SPEND",
    baselineType: "NONE",
  }
}

export type EvaluationPeriod =
  | "annual"
  | "monthly"
  | "quarterly"
  | "semi_annual"
  | "lifetime"

export interface MonthlyAccrualResult {
  accruedAmount: number
  tierAchieved: number
  rebatePercent: number
}

export function calculateMonthlyAccrual(
  monthlySpend: number,
  cumulativeSpendEndOfMonth: number,
  tiers: TierLike[],
  method: RebateMethodName = "cumulative",
  evaluationPeriod: EvaluationPeriod = "annual",
  rollingWindowSpend?: number,
): MonthlyAccrualResult {
  if (monthlySpend <= 0 || tiers.length === 0) {
    return { accruedAmount: 0, tierAchieved: 0, rebatePercent: 0 }
  }

  const fn = engine(method)

  if (evaluationPeriod === "monthly") {
    const result = fn(monthlySpend, tiers)
    return {
      accruedAmount: result.rebateEarned,
      tierAchieved: result.tierAchieved,
      rebatePercent: result.rebatePercent,
    }
  }

  if (evaluationPeriod === "quarterly" || evaluationPeriod === "semi_annual") {
    const windowSpend = rollingWindowSpend ?? monthlySpend
    if (method === "marginal") {
      const prior = Math.max(0, windowSpend - monthlySpend)
      const end = fn(windowSpend, tiers)
      const start = fn(prior, tiers)
      return {
        accruedAmount: end.rebateEarned - start.rebateEarned,
        tierAchieved: end.tierAchieved,
        rebatePercent: end.rebatePercent,
      }
    }
    const result = fn(windowSpend, tiers)
    const percentSlice = (monthlySpend * result.rebatePercent) / 100
    const windowShare = windowSpend > 0 ? monthlySpend / windowSpend : 0
    const fixedSlice = percentSlice === 0
      ? result.rebateEarned * windowShare
      : 0
    return {
      accruedAmount: percentSlice + fixedSlice,
      tierAchieved: result.tierAchieved,
      rebatePercent: result.rebatePercent,
    }
  }

  if (method === "marginal") {
    const prior = Math.max(0, cumulativeSpendEndOfMonth - monthlySpend)
    const end = fn(cumulativeSpendEndOfMonth, tiers)
    const start = fn(prior, tiers)
    return {
      accruedAmount: end.rebateEarned - start.rebateEarned,
      tierAchieved: end.tierAchieved,
      rebatePercent: end.rebatePercent,
    }
  }

  const result = fn(cumulativeSpendEndOfMonth, tiers)
  const percentSlice = (monthlySpend * result.rebatePercent) / 100
  const windowShare =
    cumulativeSpendEndOfMonth > 0 ? monthlySpend / cumulativeSpendEndOfMonth : 0
  const fixedSlice =
    percentSlice === 0 ? result.rebateEarned * windowShare : 0
  return {
    accruedAmount: percentSlice + fixedSlice,
    tierAchieved: result.tierAchieved,
    rebatePercent: result.rebatePercent,
  }
}

export interface QuarterlyTrueUpResult {
  actualRebate: number
  previousAccruals: number
  adjustment: number
  newTier: number
}

export function calculateQuarterlyTrueUp(
  quarterlySpend: number,
  tiers: TierLike[],
  previousAccruals: number[],
  method: RebateMethodName = "cumulative",
): QuarterlyTrueUpResult {
  const actual = engine(method)(quarterlySpend, tiers)
  const previous = previousAccruals.reduce((s, v) => s + v, 0)
  return {
    actualRebate: actual.rebateEarned,
    previousAccruals: previous,
    adjustment: actual.rebateEarned - previous,
    newTier: actual.tierAchieved,
  }
}

export interface AnnualSettlementResult {
  finalRebate: number
  totalAccrued: number
  settlementAmount: number
  achievedTier: number
}

export function calculateAnnualSettlement(
  annualSpend: number,
  tiers: TierLike[],
  allAccruals: number[],
  method: RebateMethodName = "cumulative",
): AnnualSettlementResult {
  const final = engine(method)(annualSpend, tiers)
  const totalAccrued = allAccruals.reduce((s, v) => s + v, 0)
  return {
    finalRebate: final.rebateEarned,
    totalAccrued,
    settlementAmount: final.rebateEarned - totalAccrued,
    achievedTier: final.tierAchieved,
  }
}

export interface MonthlySpend {
  month: string
  spend: number
}

export interface TimelineRow {
  month: string
  spend: number
  cumulativeSpend: number
  accruedAmount: number
  tierAchieved: number
  rebatePercent: number
  growthBaselineApplied?: number
}

export function buildMonthlyAccruals(
  series: MonthlySpend[],
  tiers: TierLike[],
  method: RebateMethodName = "cumulative",
  evaluationPeriod: EvaluationPeriod = "annual",
  options?: { spendBaseline?: number | null; growthBased?: boolean },
): TimelineRow[] {
  const rows: TimelineRow[] = []
  const proRatedBaseline =
    options?.growthBased &&
    options.spendBaseline != null &&
    options.spendBaseline > 0 &&
    evaluationPeriod !== "lifetime"
      ? options.spendBaseline *
        (monthsInEvaluationPeriod(evaluationPeriod) / 12)
      : 0

  function periodKeyFor(month: string): string {
    const [y, m] = month.split("-").map((n) => Number(n))
    if (evaluationPeriod === "monthly") return month
    if (evaluationPeriod === "quarterly") {
      const q = Math.floor((m - 1) / 3) + 1
      return `${y}-Q${q}`
    }
    if (evaluationPeriod === "semi_annual") {
      const h = m <= 6 ? 1 : 2
      return `${y}-H${h}`
    }
    return `${y}`
  }

  let currentPeriod: string | null = null
  let windowSpend = 0
  let displayCumulative = 0

  for (const entry of series) {
    const periodKey = periodKeyFor(entry.month)
    if (periodKey !== currentPeriod) {
      currentPeriod = periodKey
      windowSpend = 0
    }
    windowSpend += entry.spend
    displayCumulative += entry.spend

    const rollingWindowSpend =
      evaluationPeriod === "quarterly" || evaluationPeriod === "semi_annual"
        ? windowSpend
        : undefined

    if (proRatedBaseline > 0) {
      const qualifying = Math.max(0, windowSpend - proRatedBaseline)
      const priorQualifying = Math.max(
        0,
        windowSpend - entry.spend - proRatedBaseline,
      )
      const fn = engine(method)
      const endResult =
        qualifying > 0 && tiers.length > 0 ? fn(qualifying, tiers) : null
      const startResult =
        priorQualifying > 0 && tiers.length > 0
          ? fn(priorQualifying, tiers)
          : null
      rows.push({
        month: entry.month,
        spend: entry.spend,
        cumulativeSpend: displayCumulative,
        accruedAmount:
          (endResult?.rebateEarned ?? 0) - (startResult?.rebateEarned ?? 0),
        tierAchieved: endResult?.tierAchieved ?? 0,
        rebatePercent: endResult?.rebatePercent ?? 0,
        growthBaselineApplied: entry.spend - (qualifying - priorQualifying),
      })
      continue
    }

    const accrual = calculateMonthlyAccrual(
      entry.spend,
      windowSpend,
      tiers,
      method,
      evaluationPeriod,
      rollingWindowSpend,
    )
    rows.push({
      month: entry.month,
      spend: entry.spend,
      cumulativeSpend: displayCumulative,
      accruedAmount: accrual.accruedAmount,
      tierAchieved: accrual.tierAchieved,
      rebatePercent: accrual.rebatePercent,
    })
  }

  return rows
}

export interface TermAccrualConfig {
  tiers: TierLike[]
  method: RebateMethodName
  evaluationPeriod: EvaluationPeriod
  effectiveStart?: Date | null
  effectiveEnd?: Date | null
  spendBaseline?: number | null
  baselineType?: string | null
  termType?: string | null
  growthOnly?: boolean
}

export function growthBaselineOptions(config: {
  growthOnly?: boolean
  spendBaseline?: number | null
}): { spendBaseline: number | null; growthBased: boolean } {
  const growthBased =
    config.growthOnly === true &&
    config.spendBaseline != null &&
    config.spendBaseline > 0
  return {
    spendBaseline: growthBased ? (config.spendBaseline ?? null) : null,
    growthBased,
  }
}

export interface MultiTermTimelineRow extends TimelineRow {
  termContributions: {
    termIndex: number
    accruedAmount: number
    tierAchieved: number
    rebatePercent: number
  }[]
}

function monthKeyToDate(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month - 1, 1))
}

function monthKeyEndOfMonth(key: string): Date {
  const [year, month] = key.split("-").map((n) => Number(n))
  return new Date(Date.UTC(year, month, 0))
}

export type PaymentCadence = "monthly" | "quarterly" | "semi_annual" | "annual"

export interface CadenceBucket {
  periodStart: Date
  periodEnd: Date
  rebateEarned: number
  totalSpend: number
  label: string
  tierAchieved: number
  rebatePercent: number
  termCount: number
  termIndices: number[]
}

function bucketKey(month: string, cadence: PaymentCadence): string {
  const [year, mm] = month.split("-").map((n) => Number(n))
  if (cadence === "annual") return `${year}`
  if (cadence === "quarterly") {
    const quarter = Math.floor((mm - 1) / 3) + 1
    return `${year}-Q${quarter}`
  }
  if (cadence === "semi_annual") return `${year}-H${mm <= 6 ? 1 : 2}`
  return month
}

function bucketBounds(
  key: string,
  cadence: PaymentCadence,
): { periodStart: Date; periodEnd: Date; label: string } {
  if (cadence === "annual") {
    const year = Number(key)
    return {
      periodStart: new Date(Date.UTC(year, 0, 1)),
      periodEnd: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)),
      label: `${year}`,
    }
  }
  if (cadence === "quarterly") {
    const [yearStr, qStr] = key.split("-Q")
    const year = Number(yearStr)
    const q = Number(qStr)
    const startMonth = (q - 1) * 3
    return {
      periodStart: new Date(Date.UTC(year, startMonth, 1)),
      periodEnd: new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999)),
      label: `Q${q} ${year}`,
    }
  }
  if (cadence === "semi_annual") {
    const [yearStr, hStr] = key.split("-H")
    const year = Number(yearStr)
    const half = Number(hStr)
    const startMonth = half === 1 ? 0 : 6
    return {
      periodStart: new Date(Date.UTC(year, startMonth, 1)),
      periodEnd: new Date(Date.UTC(year, startMonth + 6, 0, 23, 59, 59, 999)),
      label: `H${half} ${year}`,
    }
  }
  const [year, mm] = key.split("-").map((n) => Number(n))
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ]
  return {
    periodStart: new Date(Date.UTC(year, mm - 1, 1)),
    periodEnd: new Date(Date.UTC(year, mm, 0, 23, 59, 59, 999)),
    label: `${monthNames[mm - 1]} ${year}`,
  }
}

export function bucketAccrualsByCadence(
  rows: MultiTermTimelineRow[],
  cadence: PaymentCadence,
): CadenceBucket[] {
  const byKey = new Map<
    string,
    {
      rebateEarned: number
      totalSpend: number
      topContribution: number
      tierAchieved: number
      rebatePercent: number
      termIndices: Set<number>
    }
  >()

  for (const row of rows) {
    if (row.accruedAmount <= 0) continue
    const key = bucketKey(row.month, cadence)
    let bucket = byKey.get(key)
    if (!bucket) {
      bucket = {
        rebateEarned: 0,
        totalSpend: 0,
        topContribution: -1,
        tierAchieved: 0,
        rebatePercent: 0,
        termIndices: new Set<number>(),
      }
      byKey.set(key, bucket)
    }
    bucket.rebateEarned += row.accruedAmount
    bucket.totalSpend += row.spend
    for (const c of row.termContributions) {
      bucket.termIndices.add(c.termIndex)
    }
    if (row.accruedAmount > bucket.topContribution) {
      bucket.topContribution = row.accruedAmount
      bucket.tierAchieved = row.tierAchieved
      bucket.rebatePercent = row.rebatePercent
    }
  }

  const result: CadenceBucket[] = []
  const sortedKeys = Array.from(byKey.keys()).sort()
  for (const key of sortedKeys) {
    const bucket = byKey.get(key)!
    const bounds = bucketBounds(key, cadence)
    result.push({
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      rebateEarned: bucket.rebateEarned,
      totalSpend: bucket.totalSpend,
      label: bounds.label,
      tierAchieved: bucket.tierAchieved,
      rebatePercent: bucket.rebatePercent,
      termCount: bucket.termIndices.size,
      termIndices: Array.from(bucket.termIndices).sort((x, y) => x - y),
    })
  }
  return result
}

function monthsInEvaluationPeriod(evaluationPeriod: EvaluationPeriod): number {
  if (evaluationPeriod === "monthly") return 1
  if (evaluationPeriod === "quarterly") return 3
  if (evaluationPeriod === "semi_annual") return 6
  return 12
}

export function paidShare(qualifying: number, paying: number): number {
  if (qualifying <= 0) return 1
  return Math.min(1, Math.max(0, paying / qualifying))
}

export function payableTierRebate(input: {
  earned: number
  tiers: readonly TierLike[]
  method: RebateMethodName
  tierSpend: number
  tierAchieved: number
  share: number
}): number {
  if (input.share >= 1) return input.earned
  const isFixed = (t: TierLike) =>
    t.fixedRebateAmount !== null && t.fixedRebateAmount !== undefined
  const fixed =
    input.method === "marginal"
      ? input.tiers
          .filter((t) => isFixed(t) && input.tierSpend > Number(t.spendMin))
          .reduce((sum, t) => sum + Number(t.fixedRebateAmount), 0)
      : input.tiers.some((t) => t.tierNumber === input.tierAchieved && isFixed(t))
        ? input.earned
        : 0
  const fixedPart = Math.max(0, Math.min(input.earned, fixed))
  return fixedPart + (input.earned - fixedPart) * input.share
}

export interface EvaluationPeriodBucket {
  periodStart: Date
  periodEnd: Date
  totalSpend: number
  paidSpend: number
  qualifyingSpend: number
  growthBaselineApplied: number
  rebateEarned: number
  tierAchieved: number
  rebatePercent: number
  label: string
  coverage: number
  isStub: boolean
}

function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

function formatPeriodLabel(
  start: Date,
  evaluationPeriod: EvaluationPeriod,
): string {
  const year = start.getUTCFullYear()
  const month = start.getUTCMonth()
  if (evaluationPeriod === "lifetime") {
    return "Contract total"
  }
  if (evaluationPeriod === "annual") {
    return `${year}`
  }
  if (evaluationPeriod === "semi_annual") {
    const half = month < 6 ? 1 : 2
    return `H${half} ${year}`
  }
  if (evaluationPeriod === "quarterly") {
    const q = Math.floor(month / 3) + 1
    return `Q${q} ${year}`
  }
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ]
  return `${monthNames[month]} ${year}`
}

export function buildEvaluationPeriodAccruals(
  series: MonthlySpend[],
  tiers: TierLike[],
  method: RebateMethodName,
  evaluationPeriod: EvaluationPeriod,
  effectiveStart: Date,
  options?: {
    boundedUntil?: Date
    finalEnd?: Date | null
    windows?: readonly AccrualWindow[]
    spendForWindow?: (w: AccrualWindow) => number
    paidSpendForWindow?: (w: AccrualWindow) => number
    spendBaseline?: number | null
    growthBased?: boolean
  },
): EvaluationPeriodBucket[] {
  if (tiers.length === 0) return []
  if (series.length === 0 && !(options?.windows && options.spendForWindow)) return []

  const fn = engine(method)

  const byMonth = new Map<string, number>()
  for (const s of series) byMonth.set(s.month, s.spend)

  const lastSeriesMonthKey = series[series.length - 1]?.month
  const seriesLastMonthEnd = lastSeriesMonthKey
    ? (() => {
        const [lsY, lsM] = lastSeriesMonthKey.split("-").map((n) => Number(n))
        return new Date(Date.UTC(lsY, lsM, 0, 23, 59, 59, 999))
      })()
    : effectiveStart
  const boundedUntil = options?.boundedUntil ?? seriesLastMonthEnd

  const windows =
    options?.windows ??
    buildWindowGrid({
      start: effectiveStart,
      finalEnd: options?.finalEnd ?? null,
      asOf: boundedUntil,
      evaluationPeriod,
    })?.windows ??
    []

  const growthBaseline =
    options?.growthBased && options.spendBaseline && options.spendBaseline > 0
      ? options.spendBaseline
      : 0

  const buckets: EvaluationPeriodBucket[] = []
  for (const w of windows) {
    const width =
      evaluationPeriod === "lifetime"
        ? monthsSpanned(w.periodStart, w.periodEnd)
        : monthsInEvaluationPeriod(evaluationPeriod)
    const proRatedBaseline = growthBaseline * (width / 12) * w.coverage

    let totalSpend = 0
    if (options?.spendForWindow) {
      totalSpend = options.spendForWindow(w)
    } else {
      const monthCursor = new Date(
        Date.UTC(w.periodStart.getUTCFullYear(), w.periodStart.getUTCMonth(), 1),
      )
      while (monthCursor.getTime() <= w.periodEnd.getTime()) {
        totalSpend += byMonth.get(monthKey(monthCursor)) ?? 0
        monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1)
      }
    }

    const paidSpend = options?.paidSpendForWindow
      ? options.paidSpendForWindow(w)
      : totalSpend
    const share = options?.paidSpendForWindow ? paidShare(totalSpend, paidSpend) : 1

    const tierSpend =
      proRatedBaseline > 0 ? Math.max(0, totalSpend - proRatedBaseline) : totalSpend

    const windowTiers = prorateTierLikes(tiers, w.coverage)
    const config = toSpendRebateConfig(windowTiers, method)
    const engineResult = calculateRebate(config, {
      purchases: [],
      totalSpend: tierSpend,
    })
    const fallback = fn(tierSpend, windowTiers)
    const tierAchieved =
      engineResult.tierResult?.tier.tierNumber ?? fallback.tierAchieved
    const label = formatPeriodLabel(w.periodStart, evaluationPeriod)
    buckets.push({
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
      totalSpend,
      paidSpend,
      qualifyingSpend: tierSpend,
      growthBaselineApplied: Math.max(0, totalSpend - tierSpend),
      rebateEarned: payableTierRebate({
        earned: engineResult.rebateEarned,
        tiers: windowTiers,
        method,
        tierSpend,
        tierAchieved,
        share,
      }),
      tierAchieved,
      rebatePercent: engineResult.tierResult?.tier.rebateValue ?? fallback.rebatePercent,
      label: w.isStub
        ? `${label} (to ${w.periodEnd.toISOString().slice(0, 10)})`
        : label,
      coverage: w.coverage,
      isStub: w.isStub,
    })
  }

  return buckets
}

export function buildWindowedMonthlyAccruals(
  windows: readonly AccrualWindow[],
  spend: {
    qualifying: (w: AccrualWindow) => number
    paying: (w: AccrualWindow) => number
  },
  tiers: TierLike[],
  method: RebateMethodName,
  options?: { spendBaseline?: number | null; growthBased?: boolean },
): TimelineRow[] {
  let cumulative = 0
  const rows: TimelineRow[] = []
  for (const w of windows) {
    const qualifying = spend.qualifying(w)
    const share = paidShare(qualifying, spend.paying(w))
    cumulative += qualifying
    const growth =
      options?.growthBased && options.spendBaseline != null
        ? { spendBaseline: options.spendBaseline * w.coverage, growthBased: true }
        : options
    const windowTiers = prorateTierLikes(tiers, w.coverage)
    const [row] = buildMonthlyAccruals(
      [{ month: monthKey(w.periodStart), spend: qualifying }],
      windowTiers,
      method,
      "monthly",
      growth,
    )
    rows.push({
      ...row,
      accruedAmount: payableTierRebate({
        earned: row.accruedAmount,
        tiers: windowTiers,
        method,
        tierSpend: Math.max(0, qualifying - (row.growthBaselineApplied ?? 0)),
        tierAchieved: row.tierAchieved,
        share,
      }),
      cumulativeSpend: cumulative,
    })
  }
  return rows
}

export function prorateTierLikes(tiers: TierLike[], coverage: number): TierLike[] {
  if (coverage >= 1) return tiers
  return tiers.map((t) => ({
    ...t,
    spendMin: Number(t.spendMin) * coverage,
    spendMax:
      t.spendMax === null || t.spendMax === undefined
        ? t.spendMax
        : Number(t.spendMax) * coverage,
  }))
}

export function buildMultiTermMonthlyAccruals(
  series: MonthlySpend[],
  terms: TermAccrualConfig[],
): MultiTermTimelineRow[] {
  if (terms.length === 0) {
    return series.map((entry, i) => ({
      month: entry.month,
      spend: entry.spend,
      cumulativeSpend: series
        .slice(0, i + 1)
        .reduce((s, e) => s + e.spend, 0),
      accruedAmount: 0,
      tierAchieved: 0,
      rebatePercent: 0,
      termContributions: [],
    }))
  }

  const perTermRows: TimelineRow[][] = terms.map((t) =>
    buildMonthlyAccruals(series, t.tiers, t.method, t.evaluationPeriod),
  )

  let runningCumulative = 0
  return series.map((entry, i) => {
    runningCumulative += entry.spend

    const monthStart = monthKeyToDate(entry.month)
    const monthEnd = monthKeyEndOfMonth(entry.month)

    let total = 0
    let bestTier = 0
    let bestPercent = 0
    let bestContribution = -1
    const contributions: MultiTermTimelineRow["termContributions"] = []

    for (let t = 0; t < terms.length; t++) {
      const term = terms[t]
      const startOk =
        term.effectiveStart == null || term.effectiveStart <= monthEnd
      const endOk =
        term.effectiveEnd == null || term.effectiveEnd >= monthStart
      if (!startOk || !endOk) continue

      const row = perTermRows[t][i]
      if (!row || row.accruedAmount <= 0) {
        continue
      }
      total += row.accruedAmount
      contributions.push({
        termIndex: t,
        accruedAmount: row.accruedAmount,
        tierAchieved: row.tierAchieved,
        rebatePercent: row.rebatePercent,
      })
      if (row.accruedAmount > bestContribution) {
        bestContribution = row.accruedAmount
        bestTier = row.tierAchieved
        bestPercent = row.rebatePercent
      }
    }

    return {
      month: entry.month,
      spend: entry.spend,
      cumulativeSpend: runningCumulative,
      accruedAmount: total,
      tierAchieved: bestTier,
      rebatePercent: bestPercent,
      termContributions: contributions,
    }
  })
}
