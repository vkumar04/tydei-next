import { describe, it, expect } from "vitest"
import {
  computeVendorOpportunityScore,
  dimensionShareLabel,
  roundSharesTo100,
  LEGACY_SAVED_SCORE_LABEL,
  OPPORTUNITY_SCORE_CAPTION,
  savedOpportunityScoreLabel,
  type VendorOpportunityScoreInput,
} from "../vendor-opportunity-score"
import {
  computeOpportunityEngine,
  DEFAULT_OPPORTUNITY_SCENARIO,
} from "../opportunity-engine"

const engine = computeOpportunityEngine(DEFAULT_OPPORTUNITY_SCENARIO)

const baseInput: VendorOpportunityScoreInput = {
  engine,
  targetShare: 0.6,
  rebateCostPct: 0.08,
  shareOfWalletGainPct: 0.4,
  competitiveDisplacementScore: 60,
  multiBuPenetrationScore: 50,
  competitiveThreat: "Stryker",
  hasCapital: true,
}

describe("computeVendorOpportunityScore — structure", () => {
  const r = computeVendorOpportunityScore(baseInput)

  it("overall is 0–100", () => {
    expect(r.overall).toBeGreaterThanOrEqual(0)
    expect(r.overall).toBeLessThanOrEqual(100)
  })

  it("keeps only dimensions computed from inputs", () => {
    expect(r.financial.map((d) => d.key)).toEqual([
      "revenueGrowth",
      "netUnitGrowth",
      "rebateCost",
    ])
    expect(r.strategic.map((d) => d.key)).toEqual([
      "shareOfWalletGain",
      "competitiveDisplacement",
      "multiBuPenetration",
    ])
  })

  it("drops the fixed and slider-echo dimensions", () => {
    const keys = [...r.financial, ...r.strategic].map((d) => d.key)
    for (const removed of [
      "aspImpact",
      "grossMargin",
      "marketShareGain",
      "technologyAdoption",
    ]) {
      expect(keys).not.toContain(removed)
    }
  })

  it("overall is the weighted sum renormalized over the dimensions present", () => {
    const all = [...r.financial, ...r.strategic]
    const total = all.reduce((s, d) => s + d.weight, 0)
    const sum = all.reduce((s, d) => s + d.weightedContribution, 0)
    expect(r.overall).toBe(Math.round((sum / total) * 100))
  })

  it("leaves out a dimension with no data and renormalizes", () => {
    const partial = computeVendorOpportunityScore({
      ...baseInput,
      rebateCostPct: null,
      competitiveDisplacementScore: null,
      multiBuPenetrationScore: null,
    })
    const keys = [...partial.financial, ...partial.strategic].map((d) => d.key)
    expect(keys).toEqual(["revenueGrowth", "netUnitGrowth", "shareOfWalletGain"])
    const all = [...partial.financial, ...partial.strategic]
    const total = all.reduce((s, d) => s + d.weight, 0)
    expect(total).toBe(35)
    expect(partial.overall).toBe(
      Math.round(
        (all.reduce((s, d) => s + d.weightedContribution, 0) / total) * 100,
      ),
    )
  })

  it("every dimension sub-score is 0–100", () => {
    for (const d of [...r.financial, ...r.strategic]) {
      expect(d.score).toBeGreaterThanOrEqual(0)
      expect(d.score).toBeLessThanOrEqual(100)
    }
  })

  it("reports each dimension's renormalized share of the score, summing to 100", () => {
    const all = [...r.financial, ...r.strategic]
    expect(all.reduce((s, d) => s + d.sharePct, 0)).toBeCloseTo(100, 6)
    expect(r.financial[0]!.sharePct).toBeCloseTo((15 / 60) * 100, 6)
    expect(dimensionShareLabel(r.financial[0]!.shareRounded)).toBe("25% of score")
    const partial = computeVendorOpportunityScore({
      ...baseInput,
      rebateCostPct: null,
      competitiveDisplacementScore: null,
      multiBuPenetrationScore: null,
    })
    expect(partial.financial[0]!.sharePct).toBeCloseTo((15 / 35) * 100, 6)
    const shown = [...partial.financial, ...partial.strategic].map((d) => d.shareRounded)
    expect(shown.reduce((x, y) => x + y, 0)).toBe(100)
  })

  it("rounds shares by largest remainder so the printed shares sum to 100", () => {
    expect(roundSharesTo100([1, 1, 1])).toEqual([34, 33, 33])
    expect(roundSharesTo100([15, 10, 10])).toEqual([43, 29, 28])
    expect(roundSharesTo100([15, 10, 5, 10, 10, 10]).reduce((x, y) => x + y, 0)).toBe(100)
    expect(roundSharesTo100([0, 0])).toEqual([0, 0])
  })

  it("labels a legacy saved score, which used the old ten-dimension basis", () => {
    expect(savedOpportunityScoreLabel({})).toBe(LEGACY_SAVED_SCORE_LABEL)
    expect(LEGACY_SAVED_SCORE_LABEL).toBe("Saved score (earlier model)")
    expect(savedOpportunityScoreLabel({ fitBand: "high" })).toBe(
      "Opportunity score (model estimate)",
    )
  })

  it("is captioned as a model estimate", () => {
    expect(OPPORTUNITY_SCORE_CAPTION).toBe("Model estimate")
  })
})

describe("computeVendorOpportunityScore — fit", () => {
  const r = computeVendorOpportunityScore(baseInput)

  it("echoes the engine fit band, with no probability", () => {
    expect(r.fit.band).toBe(engine.fitBand)
    expect(r).not.toHaveProperty("winProbability")
  })

  it("competitiveThreat is surfaced, null when unknown", () => {
    expect(r.fit.competitiveThreat).toBe("Stryker")
    expect(
      computeVendorOpportunityScore({ ...baseInput, competitiveThreat: undefined })
        .fit.competitiveThreat,
    ).toBeNull()
  })

  it("recommendedAction is a non-empty string", () => {
    expect(r.fit.recommendedAction.length).toBeGreaterThan(0)
  })
})

describe("computeVendorOpportunityScore — recommended offer", () => {
  const r = computeVendorOpportunityScore(baseInput)

  it("commits to the vendor's own target share, with no conversion percent", () => {
    expect(r.recommendedOffer.items[0]).toBe(
      "60% category commitment (your target share)",
    )
    expect(r.recommendedOffer).not.toHaveProperty("targetConversionPct")
  })

  it("names no hard-coded product lines", () => {
    const text = r.recommendedOffer.items.join(" ")
    expect(text).not.toMatch(/mymobility|TJA|Sports/i)
  })

  it("adds SPD financing when the deal has no capital", () => {
    const noCapital = computeVendorOpportunityScore({
      ...baseInput,
      hasCapital: false,
    })
    expect(noCapital.recommendedOffer.items).toContain("SPD financing")
  })
})
