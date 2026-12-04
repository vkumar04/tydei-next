import { describe, it, expect } from "vitest"
import { computeFacilityOpportunityScore } from "../facility-opportunity-score"
import {
  computeFacilityProspectiveModel,
  type FacilityModelAssumptions,
} from "../prospective-impact-model"

const SCREENSHOT: FacilityModelAssumptions = {
  netRevenue: 41_700_000,
  currentVendorSpend: 12_500_000,
  annualCaseVolume: 5,
  supplyCostPctOfRevenue: 0.3,
  ebitdaMarginPct: 0.3,
  dcfPctOfEbitda: 0.8,
  discountRatePct: 0.1,
  cashFlowGrowthPct: 0.03,
  dcfProjectionYears: 5,
}

describe("computeFacilityOpportunityScore — structure", () => {
  const model = computeFacilityProspectiveModel(SCREENSHOT, 625_879)
  const result = computeFacilityOpportunityScore({
    model,
    vendorConcentrationPct: 0.4,
    cashFlowTimingScore: 70,
    growthAlignmentScore: 80,
    technologyEnablementScore: 60,
  })

  it("components array has 7 entries when every input is supplied", () => {
    expect(result.components).toHaveLength(7)
  })

  it("weights are 30/20/15/10/10/10/5 in order", () => {
    const expected = [30, 20, 15, 10, 10, 10, 5]
    result.components.forEach((c, i) => expect(c.weight).toBeCloseTo(expected[i]!, 9))
  })

  it("weights sum to 100", () => {
    expect(result.components.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(100, 9)
  })

  it("overall is 0–100", () => {
    expect(result.overall).toBeGreaterThanOrEqual(0)
    expect(result.overall).toBeLessThanOrEqual(100)
  })

  it("claims no rank against historical contracts", () => {
    expect(result).not.toHaveProperty("topPercentile")
    expect(result).not.toHaveProperty("headline")
  })

  it("each component sub-score is 0–100", () => {
    for (const c of result.components) {
      expect(c.score).toBeGreaterThanOrEqual(0)
      expect(c.score).toBeLessThanOrEqual(100)
    }
  })
})

describe("computeFacilityOpportunityScore — data-only components", () => {
  const model = computeFacilityProspectiveModel(SCREENSHOT, 625_879)
  const result = computeFacilityOpportunityScore({
    model,
    vendorConcentrationPct: 0.4,
  })

  it("omits the judgment components that were not supplied", () => {
    expect(result.components.map((c) => c.key)).toEqual([
      "ebitdaImpact",
      "marginImpact",
      "dcfImpact",
      "vendorConcentration",
    ])
  })

  it("renormalizes the remaining weights to 100", () => {
    const expected = [40, 80 / 3, 20, 40 / 3]
    result.components.forEach((c, i) => expect(c.weight).toBeCloseTo(expected[i]!, 9))
    expect(result.components.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(100, 6)
  })

  it("overall is the renormalized weighted mean of the supplied components", () => {
    const [e, m, d, v] = result.components.map((c) => c.score) as [number, number, number, number]
    expect(result.overall).toBe(Math.round((e * 30 + m * 20 + d * 15 + v * 10) / 75))
    expect(result.components.reduce((s, c) => s + c.weightedContribution, 0)).toBeCloseTo(
      (e * 30 + m * 20 + d * 15 + v * 10) / 75,
      6,
    )
  })

  it("omits vendor concentration when there is no vendor data", () => {
    const r = computeFacilityOpportunityScore({ model, vendorConcentrationPct: null })
    expect(r.components.map((c) => c.key)).toEqual([
      "ebitdaImpact",
      "marginImpact",
      "dcfImpact",
    ])
    expect(r.components.reduce((s, c) => s + c.weight, 0)).toBeCloseTo(100, 6)
  })
})

describe("computeFacilityOpportunityScore — full marks → ~100", () => {
  const model = computeFacilityProspectiveModel(SCREENSHOT, 625_879)

  const result = computeFacilityOpportunityScore({
    model,
    targetEbitdaImpactPct: 0.0001,
    targetMarginPoints: 0.0001,
    vendorConcentrationPct: 0,
  })

  it("overall is ~100", () => {
    expect(result.overall).toBe(100)
  })
})

describe("computeFacilityOpportunityScore — vendor concentration risk", () => {
  const model = computeFacilityProspectiveModel(SCREENSHOT, 625_879)

  const base = {
    model,
    cashFlowTimingScore: 70,
    growthAlignmentScore: 80,
    technologyEnablementScore: 60,
  }

  it("high concentration pct lowers the concentration sub-score vs low", () => {
    const low = computeFacilityOpportunityScore({
      ...base,
      vendorConcentrationPct: 0.1,
    })
    const high = computeFacilityOpportunityScore({
      ...base,
      vendorConcentrationPct: 0.9,
    })

    const lowConc = low.components.find(
      (c) => c.key === "vendorConcentration",
    )!
    const highConc = high.components.find(
      (c) => c.key === "vendorConcentration",
    )!

    expect(highConc.score).toBeLessThan(lowConc.score)
    expect(high.overall).toBeLessThan(low.overall)
  })

  it("concentration score = (1 - pct) × 100", () => {
    const r = computeFacilityOpportunityScore({
      ...base,
      vendorConcentrationPct: 0.25,
    })
    const conc = r.components.find((c) => c.key === "vendorConcentration")!
    expect(conc.score).toBeCloseTo(75, 5)
  })
})
