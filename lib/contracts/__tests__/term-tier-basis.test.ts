import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { termTierBasis, utilizationPaidShareNote } from "@/lib/contracts/term-tier-basis"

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

describe("utilizationPaidShareNote", () => {
  it("says nothing when all spend in scope pays on the ladder", () => {
    expect(utilizationPaidShareNote(1)).toBeNull()
    expect(utilizationPaidShareNote(Number.NaN)).toBeNull()
  })

  it("explains a ladder that pays $0 because every line in scope is carved out", () => {
    const note = utilizationPaidShareNote(0)
    expect(note).toContain("carve-out term")
    expect(note).toContain("pays $0")
  })

  it("gives the paying share on a partly carved period", () => {
    expect(utilizationPaidShareNote(0.625)).toContain("62.5% of spend in scope")
  })

  it("is rendered by the Overview utilization card, which hides the percent when nothing can be earned", () => {
    const card = readFileSync(
      join(__dirname, "..", "..", "..", "components/contracts/contract-performance-card.tsx"),
      "utf8",
    )
    expect(card).toContain("utilizationPaidShareNote(util.paidShare)")
    expect(card).toContain('util.maxPossibleRebate > 0 ? formatPercent(util.utilizationPct) : "—"')
  })
})
