import { describe, expect, it } from "vitest"
import { projectedRunRateRebate } from "@/lib/contracts/projected-rebate"

const percentLadder = [
  { tierNumber: 1, spendMin: 1_000_000, spendMax: null, rebateValue: 0.1, rebateType: "percent_of_spend" as const },
  { tierNumber: 2, spendMin: 1_500_000, spendMax: null, rebateValue: 0.15, rebateType: "percent_of_spend" as const },
  { tierNumber: 3, spendMin: 2_000_000, spendMax: null, rebateValue: 0.2, rebateType: "percent_of_spend" as const },
]

describe("projectedRunRateRebate — the header's run-rate projection", () => {
  it("pays the reached tier's rate on all rolling-12 spend, rounded to cents", () => {
    expect(projectedRunRateRebate([{ rebateMethod: "cumulative", tiers: percentLadder }], 1_384_031.49)).toBe(
      138_403.15,
    )
  })

  it("moves to the next tier's rate once spend crosses its threshold", () => {
    expect(projectedRunRateRebate([{ tiers: percentLadder }], 1_600_000)).toBe(240_000)
  })

  it("is null when spend is below the first tier", () => {
    expect(projectedRunRateRebate([{ tiers: percentLadder }], 999_999.99)).toBeNull()
    expect(projectedRunRateRebate([{ tiers: percentLadder }], 0)).toBeNull()
  })

  it("is null when no term has tiers", () => {
    expect(projectedRunRateRebate([], 5_000_000)).toBeNull()
    expect(projectedRunRateRebate([{ tiers: [] }], 5_000_000)).toBeNull()
    expect(projectedRunRateRebate(null, 5_000_000)).toBeNull()
    expect(projectedRunRateRebate(undefined, 5_000_000)).toBeNull()
  })

  it("reads the first term that has tiers", () => {
    expect(
      projectedRunRateRebate([{ tiers: [] }, { tiers: percentLadder }], 1_384_031.49),
    ).toBe(138_403.15)
  })

  it("pays a fixed_rebate tier's dollar amount, not a percent of spend", () => {
    const fixed = [
      { tierNumber: 1, spendMin: 100_000, rebateValue: 25_000, rebateType: "fixed_rebate" as const },
      { tierNumber: 2, spendMin: 500_000, rebateValue: 75_000, rebateType: "fixed_rebate" as const },
    ]
    expect(projectedRunRateRebate([{ tiers: fixed }], 150_000)).toBe(25_000)
    expect(projectedRunRateRebate([{ tiers: fixed }], 600_000)).toBe(75_000)
    expect(projectedRunRateRebate([{ tiers: fixed }], 50_000)).toBeNull()
  })

  it("pays each band at its own rate under the marginal method", () => {
    const ladder = [
      { tierNumber: 1, spendMin: 0, rebateValue: 0.02, rebateType: "percent_of_spend" as const },
      { tierNumber: 2, spendMin: 100_000, rebateValue: 0.04, rebateType: "percent_of_spend" as const },
    ]
    expect(projectedRunRateRebate([{ rebateMethod: "marginal", tiers: ladder }], 150_000)).toBe(4_000)
    expect(projectedRunRateRebate([{ rebateMethod: "cumulative", tiers: ladder }], 150_000)).toBe(6_000)
    expect(projectedRunRateRebate([{ rebateMethod: null, tiers: ladder }], 150_000)).toBe(6_000)
  })

  it("treats negative or non-finite spend as zero", () => {
    const ladder = [{ tierNumber: 1, spendMin: 0, rebateValue: 0.05, rebateType: "percent_of_spend" as const }]
    expect(projectedRunRateRebate([{ tiers: ladder }], -10_000)).toBeNull()
    expect(projectedRunRateRebate([{ tiers: ladder }], Number.NaN)).toBeNull()
  })
})
