import {
  buildEvaluationPeriodAccruals,
  buildWindowedMonthlyAccruals,
  growthBaselineOptions,
  paidShare,
  payableTierRebate,
  prorateTierLikes,
} from "@/lib/contracts/accrual"
import { calculateCumulative, calculateMarginal } from "@/lib/rebates/calculate"
import {
  buildAccrualWindows,
  endOfDayUTC,
  type AccrualWindow,
} from "@/lib/contracts/recompute/accrual-windows"
import type { AccrualContract, PerTermResult } from "./types"

function monthKeyOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function applyEvaluationRebudget(ctx: {
  perTermResults: PerTermResult[]
  termsWithTiers: AccrualContract["terms"]
  contract: AccrualContract
  end: Date
}): void {
  const { perTermResults, termsWithTiers, contract, end } = ctx
  const nowForBudget = new Date()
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
    if (tailSpend > 0 && r.rows.length > 0) {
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
      const tailTiers = prorateTierLikes(r.config.tiers, coverage)
      const res =
        r.config.method === "marginal"
          ? calculateMarginal(tailTierSpend, tailTiers)
          : calculateCumulative(tailTierSpend, tailTiers)
      const tailEarned = payableTierRebate({
        earned: res.rebateEarned,
        tiers: tailTiers,
        method: r.config.method,
        tierSpend: tailTierSpend,
        tierAchieved: res.tierAchieved,
        share: paidShare(tailSpend, tailPaidSpend),
      })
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
          tierAchieved: res.tierAchieved,
          rebatePercent: res.rebatePercent,
          growthBaselineApplied:
            (r.rows[last].growthBaselineApplied ?? 0) +
            Math.max(0, tailSpend - tailTierSpend),
        }
      }
    }
  }
}
