import {
  buildEvaluationPeriodAccruals,
  buildWindowedMonthlyAccruals,
  growthBaselineOptions,
  paidShare,
  prorateTierLikes,
} from "@/lib/contracts/accrual"
import { payableRebateAtSpend } from "@/lib/contracts/open-period-payable"
import {
  buildAccrualWindows,
  endOfDayUTC,
  type AccrualWindow,
} from "@/lib/contracts/recompute/accrual-windows"
import type { AccrualContract, PerTermResult } from "./types"
import { monthKeyEndOfMonth, monthKeyToDate } from "./month-buckets"

function monthKeyOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function applyEvaluationRebudget(ctx: {
  perTermResults: PerTermResult[]
  termsWithTiers: AccrualContract["terms"]
  contract: AccrualContract
  end: Date
  asOf?: Date
}): void {
  const { perTermResults, termsWithTiers, contract, end } = ctx
  const nowForBudget = ctx.asOf ?? new Date()
  for (const r of perTermResults) {
    if (r.rows.length === 0) continue
    const projectedByMonth = new Map<string, number>()
    r.projectedByMonth = projectedByMonth
    const term = termsWithTiers[r.termIndex]
    const grid = buildAccrualWindows({
      contractEffectiveDate: contract.effectiveDate,
      contractExpirationDate: contract.expirationDate,
      effectiveStart: term.effectiveStart,
      effectiveEnd: term.effectiveEnd,
      evaluationPeriod: r.config.evaluationPeriod,
      asOf: nowForBudget,
    })
    const spendInRange = r.spendInRange
    const windowSpend =
      (inRange: ((from: Date, to: Date) => number) | undefined) =>
      (w: AccrualWindow): number =>
        inRange && grid
          ? inRange(
              new Date(Math.max(w.periodStart.getTime(), grid.start.getTime())),
              new Date(Math.min(w.periodEnd.getTime(), endOfDayUTC(end).getTime())),
            )
          : 0
    const spendForWindow = windowSpend(spendInRange)
    const latestSpendForWindow = (w: AccrualWindow): string | null => {
      if (!r.latestSpendInRange || !grid) return null
      const latest = r.latestSpendInRange(
        new Date(Math.max(w.periodStart.getTime(), grid.start.getTime())),
        new Date(Math.min(w.periodEnd.getTime(), endOfDayUTC(end).getTime())),
      )
      return latest ? latest.toISOString() : null
    }
    const paidSpendForWindow = r.paidSpendInRange
      ? windowSpend(r.paidSpendInRange)
      : spendForWindow

    if (r.config.evaluationPeriod === "monthly") {
      if (!spendInRange) continue
      const monthWindows = grid
        ? grid.openTail
          ? [...grid.windows, grid.openTail]
          : grid.windows
        : []
      const windowRows = buildWindowedMonthlyAccruals(
        monthWindows,
        { qualifying: spendForWindow, paying: paidSpendForWindow },
        r.config.tiers,
        r.config.method,
        growthBaselineOptions(r.config),
      )
      const byMonth = new Map(windowRows.map((row) => [row.month, row]))
      const openTailMonth = grid?.openTail ? monthKeyOf(grid.openTail.periodStart) : null
      const openTailRow = openTailMonth ? byMonth.get(openTailMonth) : undefined
      if (openTailMonth && openTailRow && openTailRow.accruedAmount !== 0) {
        projectedByMonth.set(openTailMonth, openTailRow.accruedAmount)
      }
      r.closedTierPeriods = (grid?.windows ?? []).flatMap((w) => {
        const row = byMonth.get(monthKeyOf(w.periodStart))
        if (!row) return []
        return [
          {
            termId: term.id,
            periodStart: w.periodStart.toISOString(),
            periodEnd: w.periodEnd.toISOString(),
            tierSpend: Math.max(0, spendForWindow(w) - (row.growthBaselineApplied ?? 0)),
            tierAchieved: row.tierAchieved,
            open: false,
          },
        ]
      })
      const lastClosed = grid?.windows.at(-1)
      const lastClosedRow = lastClosed ? byMonth.get(monthKeyOf(lastClosed.periodStart)) : undefined
      if (lastClosed && lastClosedRow) {
        r.lastClosedPeriod = {
          termId: term.id,
          periodStart: lastClosed.periodStart.toISOString(),
          periodEnd: lastClosed.periodEnd.toISOString(),
          tierSpend: Math.max(
            0,
            spendForWindow(lastClosed) - (lastClosedRow.growthBaselineApplied ?? 0),
          ),
          coverage: lastClosed.coverage,
          share: paidShare(spendForWindow(lastClosed), paidSpendForWindow(lastClosed)),
        }
      }
      if (grid?.openTail && openTailRow) {
        const qualifying = spendForWindow(grid.openTail)
        const paying = paidSpendForWindow(grid.openTail)
        r.openPeriod = {
          termId: term.id,
          periodStart: grid.openTail.periodStart.toISOString(),
          periodEnd: grid.openTail.periodEnd.toISOString(),
          qualifyingSpend: qualifying,
          payingSpend: paying,
          tierSpend: Math.max(0, qualifying - (openTailRow.growthBaselineApplied ?? 0)),
          share: paidShare(qualifying, paying),
          tierAchieved: openTailRow.tierAchieved,
          rebatePercent: openTailRow.rebatePercent,
          projected: openTailRow.accruedAmount,
          latestSpendDate: latestSpendForWindow(grid.openTail),
        }
      }
      for (let i = 0; i < r.rows.length; i++) {
        const w = byMonth.get(r.rows[i].month)
        r.rows[i] = w
          ? {
              ...r.rows[i],
              accruedAmount: w.accruedAmount,
              tierAchieved: w.tierAchieved,
              rebatePercent: w.rebatePercent,
              growthBaselineApplied: w.growthBaselineApplied,
            }
          : { ...r.rows[i], accruedAmount: 0 }
      }
      continue
    }

    const growthSubtract =
      r.config.growthOnly === true &&
      r.config.spendBaseline != null &&
      r.config.spendBaseline > 0
    const buckets = grid
      ? buildEvaluationPeriodAccruals(
          r.series,
          r.config.tiers,
          r.config.method,
          r.config.evaluationPeriod,
          grid.start,
          {
            windows: grid.windows,
            ...(spendInRange ? { spendForWindow, paidSpendForWindow } : {}),
            spendBaseline: growthSubtract ? (r.config.spendBaseline ?? null) : null,
            growthBased: growthSubtract,
          },
        )
      : []
    r.closedTierPeriods = buckets.map((b) => ({
      termId: term.id,
      periodStart: b.periodStart.toISOString(),
      periodEnd: b.periodEnd.toISOString(),
      tierSpend: b.qualifyingSpend,
      tierAchieved: b.tierAchieved,
      open: false,
    }))
    const lastBucket = buckets.at(-1)
    if (lastBucket) {
      r.lastClosedPeriod = {
        termId: term.id,
        periodStart: lastBucket.periodStart.toISOString(),
        periodEnd: lastBucket.periodEnd.toISOString(),
        tierSpend: lastBucket.qualifyingSpend,
        coverage: lastBucket.coverage,
        share: paidShare(lastBucket.totalSpend, lastBucket.paidSpend),
      }
    }
    const displayWindows = grid
      ? grid.openTail
        ? [...grid.windows, grid.openTail]
        : grid.windows
      : []
    if (spendInRange && grid && displayWindows.length > 0) {
      const displayWidthMonths =
        r.config.evaluationPeriod === "quarterly"
          ? 3
          : r.config.evaluationPeriod === "semi_annual"
            ? 6
            : 12
      const runEnd = endOfDayUTC(end).getTime()
      const seriesSpend = new Map(r.series.map((m) => [m.month, m.spend]))
      let runningWindow: (typeof displayWindows)[number] | null = null
      let running = 0
      for (let i = 0; i < r.rows.length; i++) {
        const monthStart = monthKeyToDate(r.rows[i].month).getTime()
        const monthEnd = endOfDayUTC(monthKeyEndOfMonth(r.rows[i].month)).getTime()
        const w = displayWindows.findLast(
          (x) => x.periodStart.getTime() <= monthEnd && x.periodEnd.getTime() >= monthStart,
        )
        if (!w) continue
        const windowFrom = Math.max(w.periodStart.getTime(), grid.start.getTime())
        const from = Math.max(windowFrom, monthStart)
        const to = Math.min(monthEnd, w.periodEnd.getTime(), runEnd)
        if (to < from) continue
        if (w !== runningWindow) {
          runningWindow = w
          running =
            windowFrom < monthStart
              ? spendInRange(new Date(windowFrom), new Date(monthStart - 1))
              : 0
        }
        const wholeMonth = from === monthStart && to === monthEnd
        running += wholeMonth
          ? (seriesSpend.get(r.rows[i].month) ?? 0)
          : spendInRange(new Date(from), new Date(to))
        if (running <= 0) continue
        const baseline =
          growthSubtract && r.config.spendBaseline
            ? r.config.spendBaseline * (displayWidthMonths / 12) * w.coverage
            : 0
        const step = payableRebateAtSpend({
          tierSpend: Math.max(0, running - baseline),
          tiers: prorateTierLikes(r.config.tiers, w.coverage),
          method: r.config.method,
          share: 1,
        })
        r.rows[i] = {
          ...r.rows[i],
          tierAchieved: step.tierAchieved,
          rebatePercent: step.rebatePercent,
        }
      }
    }
    for (let i = 0; i < r.rows.length; i++) {
      r.rows[i] = { ...r.rows[i], accruedAmount: 0 }
    }
    const rowIdxByMonth = new Map(r.rows.map((row, i) => [row.month, i]))
    let bucketedSpend = 0
    for (const b of buckets) {
      bucketedSpend += b.totalSpend
      if (b.rebateEarned <= 0) continue
      if (b.periodEnd.getTime() > nowForBudget.getTime()) continue
      const idx = rowIdxByMonth.get(monthKeyOf(b.periodEnd)) ?? r.rows.length - 1
      r.rows[idx] = {
        ...r.rows[idx],
        accruedAmount: r.rows[idx].accruedAmount + b.rebateEarned,
        tierAchieved: b.tierAchieved,
        rebatePercent: b.rebatePercent,
        growthBaselineApplied:
          (r.rows[idx].growthBaselineApplied ?? 0) + b.growthBaselineApplied,
      }
    }
    const openTail = grid?.openTail ?? null
    const tailSpend = spendInRange
      ? openTail
        ? spendForWindow(openTail)
        : 0
      : Math.max(0, r.series.reduce((s, m) => s + m.spend, 0) - bucketedSpend)
    const tailPaidSpend =
      spendInRange && openTail ? paidSpendForWindow(openTail) : tailSpend
    const widthMonths =
      r.config.evaluationPeriod === "quarterly"
        ? 3
        : r.config.evaluationPeriod === "semi_annual"
          ? 6
          : 12
    const coverage = openTail?.coverage ?? 1
    const proRated =
      growthSubtract && r.config.spendBaseline
        ? r.config.spendBaseline * (widthMonths / 12) * coverage
        : 0
    const tailTierSpend = Math.max(0, tailSpend - proRated)
    const tailShare = paidShare(tailSpend, tailPaidSpend)
    const tail = payableRebateAtSpend({
      tierSpend: tailTierSpend,
      tiers: prorateTierLikes(r.config.tiers, coverage),
      method: r.config.method,
      share: tailShare,
    })
    const tailEarned = tailSpend > 0 && r.rows.length > 0 ? tail.payable : 0
    if (openTail && spendInRange) {
      r.openPeriod = {
        termId: term.id,
        periodStart: openTail.periodStart.toISOString(),
        periodEnd: openTail.periodEnd.toISOString(),
        qualifyingSpend: tailSpend,
        payingSpend: tailPaidSpend,
        tierSpend: tailTierSpend,
        share: tailShare,
        tierAchieved: tail.tierAchieved,
        rebatePercent: tail.rebatePercent,
        projected: tailEarned > 0 ? tailEarned : 0,
        latestSpendDate: latestSpendForWindow(openTail),
      }
    }
    if (tailEarned > 0) {
      const last = r.rows.length - 1
      const lastMonth = r.rows[last].month
      projectedByMonth.set(
        lastMonth,
        (projectedByMonth.get(lastMonth) ?? 0) + tailEarned,
      )
      r.rows[last] = {
        ...r.rows[last],
        accruedAmount: r.rows[last].accruedAmount + tailEarned,
        tierAchieved: tail.tierAchieved,
        rebatePercent: tail.rebatePercent,
        growthBaselineApplied:
          (r.rows[last].growthBaselineApplied ?? 0) +
          Math.max(0, tailSpend - tailTierSpend),
      }
    }
  }
}
