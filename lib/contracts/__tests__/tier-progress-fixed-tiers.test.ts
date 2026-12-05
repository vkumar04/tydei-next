import { describe, it, expect } from "vitest"
import {
  calculateTierProgress,
  tierProgressEngineTiers,
} from "@/lib/contracts/tier-progress"

describe("tier progress on a fixed-dollar ladder", () => {
  it("projects the dollar step to the next tier, not dollars read as a percent", () => {
    const tiers = tierProgressEngineTiers([
      { tierNumber: 1, spendMin: 0, rebateType: "fixed_rebate", rebateValue: 10_000 },
      { tierNumber: 2, spendMin: 3_500_000, rebateType: "fixed_rebate", rebateValue: 17_500 },
    ])
    const progress = calculateTierProgress(3_000_000, tiers, "cumulative")
    expect(progress.nextTier?.tierNumber).toBe(2)
    expect(progress.projectedAdditionalRebate).toBe(7_500)
  })

  it("keeps percent tiers on the engine's percent units", () => {
    const tiers = tierProgressEngineTiers([
      { tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 0.03 },
      { tierNumber: 2, spendMin: 1_000_000, rebateType: "percent_of_spend", rebateValue: 0.05 },
    ])
    const progress = calculateTierProgress(500_000, tiers, "cumulative")
    expect(progress.projectedAdditionalRebate).toBeCloseTo(50_000 - 15_000)
  })

  it("gives per-unit tiers no spend-based projection", () => {
    const tiers = tierProgressEngineTiers([
      { tierNumber: 1, spendMin: 0, rebateType: "per_procedure_rebate", rebateValue: 75 },
      { tierNumber: 2, spendMin: 100, rebateType: "per_procedure_rebate", rebateValue: 100 },
    ])
    expect(calculateTierProgress(50, tiers, "cumulative").projectedAdditionalRebate).toBe(0)
  })
})
