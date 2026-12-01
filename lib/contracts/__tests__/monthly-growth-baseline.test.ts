import { describe, it, expect } from "vitest"
import {
  buildEvaluationPeriodAccruals,
  buildMonthlyAccruals,
  growthBaselineOptions,
  type MonthlySpend,
} from "@/lib/contracts/accrual"
import type { TierLike } from "@/lib/rebates/calculate"

const tiers: TierLike[] = [
  { tierNumber: 1, spendMin: 0, spendMax: 50_000, rebateValue: 2 },
  { tierNumber: 2, spendMin: 50_000, spendMax: null, rebateValue: 4 },
]

const series: MonthlySpend[] = [
  { month: "2025-01", spend: 40_000 },
  { month: "2025-02", spend: 110_000 },
  { month: "2025-03", spend: 5_000 },
]

describe("monthly-eval growth baseline", () => {
  it("subtracts the pro-rated baseline (annual / 12) before tier math when growthOnly", () => {
    const opts = growthBaselineOptions({ growthOnly: true, spendBaseline: 120_000 })
    const rows = buildMonthlyAccruals(series, tiers, "cumulative", "monthly", opts)
    expect(rows.map((r) => r.accruedAmount)).toEqual([600, 4000, 0])
    expect(rows.map((r) => r.tierAchieved)).toEqual([1, 2, 0])
    expect(rows.map((r) => r.growthBaselineApplied)).toEqual([10_000, 10_000, 5_000])
  })

  it("matches the period-evaluation path for the same monthly windows", () => {
    const opts = growthBaselineOptions({ growthOnly: true, spendBaseline: 120_000 })
    const monthly = buildMonthlyAccruals(series, tiers, "cumulative", "monthly", opts)
    const period = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "monthly",
      new Date("2025-01-01T00:00:00Z"),
      { boundedUntil: new Date("2025-03-31T23:59:59.999Z"), ...opts },
    )
    expect(monthly.map((r) => r.accruedAmount)).toEqual(
      period.map((b) => b.rebateEarned),
    )
  })

  it("ignores the baseline when the term earns from dollar one", () => {
    const opts = growthBaselineOptions({ growthOnly: false, spendBaseline: 120_000 })
    expect(opts.growthBased).toBe(false)
    const withOpts = buildMonthlyAccruals(series, tiers, "cumulative", "monthly", opts)
    const plain = buildMonthlyAccruals(series, tiers, "cumulative", "monthly")
    expect(withOpts).toEqual(plain)
    expect(plain.map((r) => r.accruedAmount)).toEqual([800, 4400, 100])
  })

  it("makes a quarterly window sum to the period engine on growth spend", () => {
    const opts = growthBaselineOptions({ growthOnly: true, spendBaseline: 120_000 })
    const rows = buildMonthlyAccruals(series, tiers, "cumulative", "quarterly", opts)
    const total = rows.reduce((s, r) => s + r.accruedAmount, 0)
    expect(total).toBeCloseTo((155_000 - 30_000) * 0.04, 6)
  })
})
