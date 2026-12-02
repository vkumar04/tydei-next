import { describe, it, expect } from "vitest"
import { termTierBasis } from "@/lib/contracts/term-tier-basis"

const term = {
  termType: "spend_rebate",
  tiers: [
    { tierNumber: 1, spendMin: 0 },
    { tierNumber: 2, spendMin: 100_000 },
    { tierNumber: 3, spendMin: 200_000 },
  ],
}

describe("termTierBasis", () => {
  it("takes the tier and spend from the open-period state when one is given", () => {
    expect(
      termTierBasis({ term, effectiveSpend: 250_000, tierState: { tierSpend: 130_000, tierAchieved: 2 } }),
    ).toEqual({ tierSpend: 130_000, currentTierNumber: 2, growthBaselineApplied: 120_000 })
  })

  it("resolves the tier from the effective spend without a state", () => {
    expect(termTierBasis({ term, effectiveSpend: 250_000 })).toEqual({
      tierSpend: 250_000,
      currentTierNumber: 3,
      growthBaselineApplied: 0,
    })
  })
})

