import { describe, it, expect } from "vitest"
import {
  calculateMonthlyAccrual,
  calculateQuarterlyTrueUp,
  calculateAnnualSettlement,
  buildMonthlyAccruals,
  type MonthlySpend,
} from "@/lib/contracts/accrual"
import type { TierLike } from "@/lib/rebates/calculate"

const TIERS: TierLike[] = [
  { tierNumber: 1, spendMin: 0, spendMax: 50_000, rebateValue: 2 },
  { tierNumber: 2, spendMin: 50_000, spendMax: 100_000, rebateValue: 3 },
  { tierNumber: 3, spendMin: 100_000, spendMax: null, rebateValue: 4 },
]

describe("calculateMonthlyAccrual", () => {
  it("accrues at the currently-achieved tier rate (cumulative)", () => {
    const result = calculateMonthlyAccrual(10_000, 30_000, TIERS, "cumulative")
    expect(result.accruedAmount).toBe(200)
    expect(result.tierAchieved).toBe(1)
  })

  it("accrues at the promoted tier rate once cumulative crosses threshold", () => {
    const result = calculateMonthlyAccrual(15_000, 60_000, TIERS, "cumulative")
    expect(result.accruedAmount).toBe(450)
    expect(result.tierAchieved).toBe(2)
  })

  it("marginal method applies rates across brackets for the monthly delta", () => {
    const result = calculateMonthlyAccrual(20_000, 60_000, TIERS, "marginal")
    expect(result.accruedAmount).toBe(500)
  })

  it("zero spend returns zero accrual", () => {
    const result = calculateMonthlyAccrual(0, 30_000, TIERS, "cumulative")
    expect(result.accruedAmount).toBe(0)
  })
})

describe("calculateQuarterlyTrueUp", () => {
  it("returns positive adjustment when tier bump means past months under-accrued", () => {
    const previousAccruals = [300, 400, 400]
    const result = calculateQuarterlyTrueUp(55_000, TIERS, previousAccruals, "cumulative")
    expect(result.actualRebate).toBe(1_650)
    expect(result.previousAccruals).toBe(1_100)
    expect(result.adjustment).toBe(550)
    expect(result.newTier).toBe(2)
  })

  it("returns negative adjustment when over-accrued", () => {
    const result = calculateQuarterlyTrueUp(30_000, TIERS, [400, 400], "cumulative")
    expect(result.adjustment).toBe(-200)
  })
})

describe("calculateAnnualSettlement", () => {
  it("settles to the final year rebate and returns the delta vs accruals", () => {
    const monthlyAccruals = Array(12).fill(350)
    const result = calculateAnnualSettlement(150_000, TIERS, monthlyAccruals, "cumulative")
    expect(result.finalRebate).toBe(6_000)
    expect(result.totalAccrued).toBe(4_200)
    expect(result.settlementAmount).toBe(1_800)
    expect(result.achievedTier).toBe(3)
  })

  it("marginal settlement totals bracket earnings", () => {
    const result = calculateAnnualSettlement(150_000, TIERS, [0], "marginal")
    expect(result.finalRebate).toBe(4_500)
    expect(result.achievedTier).toBe(3)
  })
})

describe("buildMonthlyAccruals", () => {
  it("produces a running accrual timeline from a monthly-spend series", () => {
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 10_000 },
      { month: "2026-02", spend: 15_000 },
      { month: "2026-03", spend: 30_000 },
    ]
    const result = buildMonthlyAccruals(series, TIERS, "cumulative")
    expect(result[0].accruedAmount).toBe(200)
    expect(result[1].accruedAmount).toBe(300)
    expect(result[2].accruedAmount).toBe(900)
    expect(result[2].tierAchieved).toBe(2)
    expect(result[2].cumulativeSpend).toBe(55_000)
  })
})

describe("buildMonthlyAccruals — evaluationPeriod", () => {
  const TWO_TIERS: TierLike[] = [
    { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateValue: 2 },
    { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 3 },
  ]

  it("tier 1 pays on the first month of monthly-eval when spend meets spendMin=0", () => {
    const series: MonthlySpend[] = [{ month: "2026-01", spend: 50_000 }]
    const rows = buildMonthlyAccruals(series, TWO_TIERS, "cumulative", "monthly")
    expect(rows[0].tierAchieved).toBe(1)
    expect(rows[0].accruedAmount).toBe(1_000)
    expect(rows[0].rebatePercent).toBe(2)
  })

  it("monthly eval qualifies tier from this month's spend — not cumulative annual", () => {
    const annualLadder: TierLike[] = [
      { tierNumber: 1, spendMin: 300_000, spendMax: 600_000, rebateValue: 2 },
      { tierNumber: 2, spendMin: 600_000, spendMax: null, rebateValue: 4 },
    ]
    const series: MonthlySpend[] = Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, "0")}`,
      spend: 50_000,
    }))
    const monthly = buildMonthlyAccruals(
      series,
      annualLadder,
      "cumulative",
      "monthly",
    )
    for (const row of monthly) {
      expect(row.tierAchieved).toBe(0)
      expect(row.rebatePercent).toBe(0)
      expect(row.accruedAmount).toBe(0)
    }

    const annual = buildMonthlyAccruals(series, annualLadder, "cumulative")
    expect(annual[11].tierAchieved).toBe(2)
    expect(annual[11].accruedAmount).toBe(2_000)
  })

  it("monthly eval pays rebate when this month's spend meets tier 1 — even though annual-sized ladder would not accrue under annual eval", () => {
    const monthlyLadder: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 40_000, rebateValue: 2 },
      { tierNumber: 2, spendMin: 40_000, spendMax: 80_000, rebateValue: 3 },
      { tierNumber: 3, spendMin: 80_000, spendMax: null, rebateValue: 5 },
    ]
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 50_000 },
      { month: "2026-02", spend: 50_000 },
    ]
    const monthly = buildMonthlyAccruals(
      series,
      monthlyLadder,
      "cumulative",
      "monthly",
    )
    expect(monthly[0].tierAchieved).toBe(2)
    expect(monthly[0].rebatePercent).toBe(3)
    expect(monthly[0].accruedAmount).toBe(1_500)
    expect(monthly[1].tierAchieved).toBe(2)
    expect(monthly[1].accruedAmount).toBe(1_500)

    const annual = buildMonthlyAccruals(series, monthlyLadder, "cumulative")
    expect(annual[0].accruedAmount).toBe(1_500)
    expect(annual[1].accruedAmount).toBe(2_500)
  })

  it("annual eval (default) is unchanged by the evaluationPeriod param", () => {
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 10_000 },
      { month: "2026-02", spend: 15_000 },
      { month: "2026-03", spend: 30_000 },
    ]
    const withoutParam = buildMonthlyAccruals(series, TIERS, "cumulative")
    const withAnnual = buildMonthlyAccruals(
      series,
      TIERS,
      "cumulative",
      "annual",
    )
    expect(withAnnual).toEqual(withoutParam)
  })

  it("quarterly eval accumulates within a calendar quarter", () => {
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 20_000 },
      { month: "2026-02", spend: 20_000 },
      { month: "2026-03", spend: 20_000 },
    ]
    const rows = buildMonthlyAccruals(
      series,
      [
        { tierNumber: 1, spendMin: 0, spendMax: 50_000, rebateValue: 2 },
        { tierNumber: 2, spendMin: 50_000, spendMax: 100_000, rebateValue: 3 },
      ],
      "cumulative",
      "quarterly",
    )
    expect(rows[0].tierAchieved).toBe(1)
    expect(rows[0].accruedAmount).toBe(400)
    expect(rows[1].tierAchieved).toBe(1)
    expect(rows[1].accruedAmount).toBe(400)
    expect(rows[2].tierAchieved).toBe(2)
    expect(rows[2].accruedAmount).toBe(600)
  })

  it("quarterly eval RESETS at the calendar-quarter boundary (Vick rule 2026-04-20)", () => {
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 0 },
      { month: "2026-02", spend: 0 },
      { month: "2026-03", spend: 150 },
      { month: "2026-04", spend: 50 },
      { month: "2026-05", spend: 0 },
      { month: "2026-06", spend: 0 },
    ]
    const rows = buildMonthlyAccruals(
      series,
      [
        { tierNumber: 1, spendMin: 0, spendMax: 100, rebateValue: 5 },
        { tierNumber: 2, spendMin: 101, spendMax: 200, rebateValue: 10 },
      ],
      "cumulative",
      "quarterly",
    )
    expect(rows[2].tierAchieved).toBe(2)
    expect(rows[3].tierAchieved).toBe(1)
    expect(rows[3].accruedAmount).toBeCloseTo(2.5, 2)
  })

  it("annual eval resets at the calendar-year boundary", () => {
    const series: MonthlySpend[] = [
      { month: "2026-01", spend: 600 },
      { month: "2027-01", spend: 200 },
    ]
    const rows = buildMonthlyAccruals(
      series,
      [
        { tierNumber: 1, spendMin: 0, spendMax: 500, rebateValue: 2 },
        { tierNumber: 2, spendMin: 500, spendMax: null, rebateValue: 5 },
      ],
      "cumulative",
      "annual",
    )
    expect(rows[0].tierAchieved).toBe(2)
    expect(rows[1].tierAchieved).toBe(1)
  })
})

import { contractTypeEarnsRebates } from "@/lib/contract-definitions"

describe("contractTypeEarnsRebates — R5.6 pricing-only gate", () => {
  it("returns false for pricing_only (the fix)", () => {
    expect(contractTypeEarnsRebates("pricing_only")).toBe(false)
  })

  it("returns true for usage, service, tie_in, grouped (rebate-bearing types)", () => {
    expect(contractTypeEarnsRebates("usage")).toBe(true)
    expect(contractTypeEarnsRebates("service")).toBe(true)
    expect(contractTypeEarnsRebates("tie_in")).toBe(true)
    expect(contractTypeEarnsRebates("grouped")).toBe(true)
  })

  it("returns true for capital (consumable portion of capital contracts can still rebate)", () => {
    expect(contractTypeEarnsRebates("capital")).toBe(true)
  })
})
