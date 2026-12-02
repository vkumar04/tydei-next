import { describe, it, expect } from "vitest"
import { calculateRebateUtilization } from "@/lib/contracts/performance"

const TIERS = [
  { tierNumber: 1, spendMin: 0, spendMax: 200_000, rebateValue: 5 },
  { tierNumber: 2, spendMin: 200_001, spendMax: null, rebateValue: 10 },
]

describe("calculateRebateUtilization — respects rebateMethod", () => {
  it("RETROACTIVE (cumulative): at top tier, actual == max → 100% utilization, $0 missed", () => {
    const r = calculateRebateUtilization(1_260_401, TIERS, "cumulative")
    expect(r.actualRebate).toBe(126_040.1)
    expect(r.maxPossibleRebate).toBe(126_040.1)
    expect(r.utilizationPct).toBe(100)
    expect(r.missedRebate).toBe(0)
  })

  it("MARGINAL: tier 1 slice earns at lower rate → actual < max → <100% utilization", () => {
    const r = calculateRebateUtilization(1_260_401, TIERS, "marginal")
    expect(r.actualRebate).toBeCloseTo(116_040.1, 0)
    expect(r.maxPossibleRebate).toBeCloseTo(126_040.1, 0)
    expect(r.utilizationPct).toBeCloseTo((116_040.1 / 126_040.1) * 100, 0)
    expect(r.missedRebate).toBeCloseTo(10_000, 0)
  })

  it("Bug regression (Charles 2026-04-23): marginal math exposes the tier-1 gap", () => {
    const retroactive = calculateRebateUtilization(1_260_401, TIERS, "cumulative")
    const marginal = calculateRebateUtilization(1_260_401, TIERS, "marginal")
    expect(retroactive.utilizationPct).toBe(100)
    expect(marginal.utilizationPct).toBeLessThan(100)
    expect(marginal.missedRebate).toBeGreaterThan(0)
  })

  it("defaults to cumulative when method omitted (back-compat)", () => {
    const r = calculateRebateUtilization(1_260_401, TIERS)
    expect(r.utilizationPct).toBe(100)
  })

  it("fixed_rebate tiers use the flat dollar amount, NOT spend × value (Charles 2026-06-07)", () => {
    const FIXED_TIERS = [
      {
        tierNumber: 1,
        spendMin: 0,
        spendMax: 1_000_000,
        rebateValue: 0,
        fixedRebateAmount: 10_000,
      },
      {
        tierNumber: 2,
        spendMin: 1_000_001,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 17_500,
      },
    ]
    const bigSpend = 3_810_450
    const r = calculateRebateUtilization(bigSpend, FIXED_TIERS, "cumulative")
    expect(r.actualRebate).toBe(17_500)
    expect(r.maxPossibleRebate).toBe(17_500)
    expect(r.utilizationPct).toBe(100)
    expect(r.missedRebate).toBe(0)
    expect(r.actualRebate).toBeLessThan(1_000_000)
    expect(r.maxPossibleRebate).toBeLessThan(1_000_000)
  })

  it("fixed_rebate at a lower tier → that tier's flat amount, max = top tier flat amount", () => {
    const FIXED_TIERS = [
      {
        tierNumber: 1,
        spendMin: 0,
        spendMax: 1_000_000,
        rebateValue: 0,
        fixedRebateAmount: 10_000,
      },
      {
        tierNumber: 2,
        spendMin: 1_000_001,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 17_500,
      },
    ]
    const r = calculateRebateUtilization(500_000, FIXED_TIERS, "cumulative")
    expect(r.actualRebate).toBe(10_000)
    expect(r.maxPossibleRebate).toBe(17_500)
    expect(r.missedRebate).toBe(7_500)
  })

  it("returns zeros for no-tier input", () => {
    const r = calculateRebateUtilization(100_000, [])
    expect(r).toEqual({
      actualRebate: 0,
      maxPossibleRebate: 0,
      utilizationPct: 0,
      missedRebate: 0,
      additionalSpendForMaxTier: 0,
    })
  })
})
