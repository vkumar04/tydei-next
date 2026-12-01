import { describe, it, expect } from "vitest"
import {
  buildEvaluationPeriodAccruals,
  type MonthlySpend,
} from "@/lib/contracts/accrual"
import type { TierLike } from "@/lib/rebates/calculate"

const TIERS_3PCT: TierLike[] = [
  { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 3 },
]

function twelveMonthsFrom(year: number, tenKPerMonth: number): MonthlySpend[] {
  const months: MonthlySpend[] = []
  for (let m = 1; m <= 12; m++) {
    months.push({
      month: `${year}-${String(m).padStart(2, "0")}`,
      spend: tenKPerMonth,
    })
  }
  return months
}

describe("buildEvaluationPeriodAccruals — lifetime (bugs.rtfd 2026-06-13)", () => {
  it("emits ONE window over the whole contract; tier qualifies on cumulative spend", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 825_000, spendMax: null, rebateValue: 2 },
    ]
    const series: MonthlySpend[] = []
    for (const y of [2024, 2025, 2026])
      for (let m = 1; m <= 12; m++)
        series.push({ month: `${y}-${String(m).padStart(2, "0")}`, spend: 28_333.34 })
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "lifetime",
      new Date(Date.UTC(2024, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2027, 0, 15)),
        finalEnd: new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999)),
      },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].label).toBe("Contract total")
    const total = 28_333.34 * 36
    expect(buckets[0].totalSpend).toBeCloseTo(total, 1)
    expect(buckets[0].tierAchieved).toBe(1)
    expect(buckets[0].rebateEarned).toBeCloseTo(total * 0.02, 1)
  })

  it("an annual term on the same series earns $0 (no single year clears $825K)", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 825_000, spendMax: null, rebateValue: 2 },
    ]
    const series: MonthlySpend[] = []
    for (const y of [2024, 2025, 2026])
      for (let m = 1; m <= 12; m++)
        series.push({ month: `${y}-${String(m).padStart(2, "0")}`, spend: 28_333.34 })
    const buckets = buildEvaluationPeriodAccruals(
      series, tiers, "cumulative", "annual",
      new Date(Date.UTC(2024, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999)) },
    )
    expect(buckets.every((b) => b.rebateEarned === 0)).toBe(true)
  })
})

describe("buildEvaluationPeriodAccruals — annual (W1.W-B1)", () => {
  it("emits ONE row at period-end for a 12-month annual term", () => {
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )

    expect(buckets.length).toBe(1)
    const only = buckets[0]
    expect(only.totalSpend).toBe(120_000)
    expect(only.rebateEarned).toBe(3_600)
    expect(only.tierAchieved).toBe(1)
    expect(only.periodStart.toISOString()).toBe("2025-01-01T00:00:00.000Z")
    expect(only.periodEnd.getUTCFullYear()).toBe(2025)
    expect(only.periodEnd.getUTCMonth()).toBe(11)
    expect(only.periodEnd.getUTCDate()).toBe(31)
  })

  it("emits ZERO rows before the annual period completes", () => {
    const series: MonthlySpend[] = Array.from({ length: 6 }, (_, i) => ({
      month: `2025-${String(i + 1).padStart(2, "0")}`,
      spend: 10_000,
    }))
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2025, 6, 19)) },
    )
    expect(buckets.length).toBe(0)
  })

  it("stacks multiple annual periods when the series spans years", () => {
    const series = [
      ...twelveMonthsFrom(2024, 10_000),
      ...twelveMonthsFrom(2025, 10_000),
    ]
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "annual",
      new Date(Date.UTC(2024, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )
    expect(buckets.length).toBe(2)
    expect(buckets[0].periodStart.getUTCFullYear()).toBe(2024)
    expect(buckets[0].rebateEarned).toBe(3_600)
    expect(buckets[1].periodStart.getUTCFullYear()).toBe(2025)
    expect(buckets[1].rebateEarned).toBe(3_600)
  })

  it("drops incomplete trailing windows (period-end > boundedUntil)", () => {
    const series: MonthlySpend[] = [
      ...twelveMonthsFrom(2024, 10_000),
      { month: "2025-01", spend: 10_000 },
      { month: "2025-02", spend: 10_000 },
      { month: "2025-03", spend: 10_000 },
    ]
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "annual",
      new Date(Date.UTC(2024, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2025, 5, 19)) },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].periodStart.getUTCFullYear()).toBe(2024)
  })
})

describe("buildEvaluationPeriodAccruals — semi_annual / quarterly", () => {
  it("semi-annual: TWO rows per year each worth half the annual spend", () => {
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "semi_annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )
    expect(buckets.length).toBe(2)
    expect(buckets[0].totalSpend).toBe(60_000)
    expect(buckets[0].rebateEarned).toBe(1_800)
    expect(buckets[0].periodEnd.getUTCMonth()).toBe(5)
    expect(buckets[0].periodEnd.getUTCDate()).toBe(30)
    expect(buckets[1].periodEnd.getUTCMonth()).toBe(11)
    expect(buckets[1].periodEnd.getUTCDate()).toBe(31)
  })

  it("quarterly: FOUR rows per year each worth one quarter of the spend", () => {
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      TIERS_3PCT,
      "cumulative",
      "quarterly",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2025, 11, 31, 23, 59, 59, 999)) },
    )
    expect(buckets.length).toBe(4)
    for (const b of buckets) {
      expect(b.totalSpend).toBe(30_000)
      expect(b.rebateEarned).toBe(900)
    }
    expect(buckets[0].periodEnd.getUTCMonth()).toBe(2)
    expect(buckets[0].periodEnd.getUTCDate()).toBe(31)
    expect(buckets[3].periodEnd.getUTCMonth()).toBe(11)
    expect(buckets[3].periodEnd.getUTCDate()).toBe(31)
  })
})

describe("buildEvaluationPeriodAccruals — tier qualification runs on aggregate spend", () => {
  it("annual cumulative: $120K crosses the $100K tier 2 threshold once the year closes", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateValue: 3 },
      { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].totalSpend).toBe(120_000)
    expect(buckets[0].rebateEarned).toBe(6_000)
    expect(buckets[0].tierAchieved).toBe(2)
  })

  it("annual marginal: $120K splits $100K @ 3% + $20K @ 5% = $4,000", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateValue: 3 },
      { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "marginal",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].rebateEarned).toBe(4_000)
    expect(buckets[0].tierAchieved).toBe(2)
  })
})

describe("buildEvaluationPeriodAccruals — growth-baseline (Charles 2026-04-25)", () => {
  it("annual: $120K spend with $100K annual baseline → tiers see $20K", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2026, 3, 19)),
        spendBaseline: 100_000,
        growthBased: true,
      },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].totalSpend).toBe(120_000)
    expect(buckets[0].rebateEarned).toBe(1_000)
    expect(buckets[0].qualifyingSpend).toBe(20_000)
    expect(buckets[0].growthBaselineApplied).toBe(100_000)
    expect(buckets[0].qualifyingSpend * 0.05).toBe(buckets[0].rebateEarned)
  })

  it("no baseline: qualifyingSpend === totalSpend, cut is 0", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      { boundedUntil: new Date(Date.UTC(2026, 3, 19)) },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].qualifyingSpend).toBe(120_000)
    expect(buckets[0].growthBaselineApplied).toBe(0)
  })

  it("below-baseline: cut is capped at gross spend (never negative basis)", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 5_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2026, 3, 19)),
        spendBaseline: 100_000,
        growthBased: true,
      },
    )
    expect(buckets[0].qualifyingSpend).toBe(0)
    expect(buckets[0].growthBaselineApplied).toBe(60_000)
    expect(buckets[0].rebateEarned).toBe(0)
  })

  it("quarterly: pro-rates the annual baseline to the period (÷4)", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series: MonthlySpend[] = [
      { month: "2025-01", spend: 15_000 },
      { month: "2025-02", spend: 12_000 },
      { month: "2025-03", spend: 13_000 },
    ]
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "quarterly",
      new Date(Date.UTC(2025, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2025, 2, 31, 23, 59, 59, 999)),
        spendBaseline: 100_000,
        growthBased: true,
      },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].totalSpend).toBe(40_000)
    expect(buckets[0].rebateEarned).toBe(750)
  })

  it("below-baseline: spend < pro-rated baseline → $0 rebate (no negative slice)", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 5_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2026, 3, 19)),
        spendBaseline: 100_000,
        growthBased: true,
      },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].totalSpend).toBe(60_000)
    expect(buckets[0].rebateEarned).toBe(0)
  })

  it("growthBased=false (default): full spend reaches the engine even with spendBaseline set", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const series = twelveMonthsFrom(2025, 10_000)
    const buckets = buildEvaluationPeriodAccruals(
      series,
      tiers,
      "cumulative",
      "annual",
      new Date(Date.UTC(2025, 0, 1)),
      {
        boundedUntil: new Date(Date.UTC(2026, 3, 19)),
        spendBaseline: 100_000,
      },
    )
    expect(buckets.length).toBe(1)
    expect(buckets[0].rebateEarned).toBe(6_000)
  })

  it("bugs.rtfd 2026-06-13 #1: baseline 1M, spend 5M, 10% → growth=400K, from-dollar-one=500K", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 10 },
    ]
    const series = twelveMonthsFrom(2025, 5_000_000 / 12)
    const opts = {
      boundedUntil: new Date(Date.UTC(2026, 3, 19)),
      spendBaseline: 1_000_000,
    }
    const anchor = new Date(Date.UTC(2025, 0, 1))
    const growth = buildEvaluationPeriodAccruals(series, tiers, "cumulative", "annual", anchor, {
      ...opts,
      growthBased: true,
    })
    expect(growth[0].rebateEarned).toBeCloseTo(400_000, 2)
    const fromDollarOne = buildEvaluationPeriodAccruals(series, tiers, "cumulative", "annual", anchor, opts)
    expect(fromDollarOne[0].rebateEarned).toBeCloseTo(500_000, 2)
  })
})
