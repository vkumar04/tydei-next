import { describe, it, expect } from "vitest"
import {
  computeOpportunityEngine,
  DEFAULT_OPPORTUNITY_SCENARIO,
  fitBandForScore,
  OPPORTUNITY_FIT_CAPTION,
  opportunityFitScore,
  savedOpportunityFitLabel,
  type OpportunityScenarioInput,
} from "../opportunity-engine"

describe("computeOpportunityEngine", () => {
  it("incremental revenue = target − current vendor revenue", () => {
    const r = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      addressableSpend: 10_000_000,
      currentShare: 0.1,
      targetShare: 0.5,
      priceChangePct: 0,
      expectedVolumeGrowthPct: 0,
    })
    expect(r.currentRevenue).toBeCloseTo(1_000_000, 0)
    expect(r.targetRevenue).toBeCloseTo(5_000_000, 0)
    expect(r.incrementalRevenue).toBeCloseTo(4_000_000, 0)
  })

  it("returns no blended market share figure", () => {
    const r = computeOpportunityEngine(DEFAULT_OPPORTUNITY_SCENARIO)
    expect(r).not.toHaveProperty("blendedMarketShare")
    expect(r).not.toHaveProperty("winProbability")
    expect(r).not.toHaveProperty("winProbabilityBand")
  })

  it("a price cut yields more units per revenue dollar (net unit impact up)", () => {
    const base: OpportunityScenarioInput = {
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      currentShare: 0.1,
      targetShare: 0.3,
      expectedVolumeGrowthPct: 0,
    }
    const flat = computeOpportunityEngine({ ...base, priceChangePct: 0 })
    const cut = computeOpportunityEngine({ ...base, priceChangePct: -0.1 })
    expect(cut.netUnitImpact).toBeGreaterThan(flat.netUnitImpact)
  })

  it("capital/robotic revenue is reported separately from territory recurring", () => {
    const r = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      capitalRoboticRevenue: 1_300_000,
      recurringServiceRevenue: 5_600_000,
    })
    expect(r.capitalRoboticRevenue).toBe(1_300_000)
    expect(r.territoryRecurringRevenue).toBe(5_600_000)
  })

  it("opportunity fit: aggressive deal is high, soft ambitious deal is low", () => {
    const aggressive = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      priceChangePct: -0.12,
      currentShare: 0.4,
      targetShare: 0.55,
      expectedVolumeGrowthPct: 0.1,
      incumbentStrength: 0.3,
    })
    const softAmbitious = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      priceChangePct: 0,
      currentShare: 0.05,
      targetShare: 0.6,
      expectedVolumeGrowthPct: 0.02,
      incumbentStrength: 0.7,
    })
    expect(aggressive.fitBand).toBe("high")
    expect(softAmbitious.fitBand).toBe("low")
  })

  it("a stronger incumbent lowers the fit score, all else equal", () => {
    const args = { priceChangePct: 0, shareGap: 0.2, expectedVolumeGrowthPct: 0 }
    expect(opportunityFitScore({ ...args, incumbent: 0.9 })).toBeLessThan(
      opportunityFitScore({ ...args, incumbent: 0.2 }),
    )
  })

  it("bands the fit score at 0.35 and 0.6", () => {
    expect(fitBandForScore(0.34)).toBe("low")
    expect(fitBandForScore(0.35)).toBe("medium")
    expect(fitBandForScore(0.59)).toBe("medium")
    expect(fitBandForScore(0.6)).toBe("high")
  })

  it("labels the fit as a model estimate, not a probability", () => {
    expect(OPPORTUNITY_FIT_CAPTION).toMatch(/model estimate/)
    expect(OPPORTUNITY_FIT_CAPTION).toMatch(/not a probability/)
  })

  it("shows a saved scenario's fit as a band, never a percent", () => {
    expect(savedOpportunityFitLabel({ fitBand: "medium" })).toBe("Medium")
    expect(savedOpportunityFitLabel({ winProbability: 0.72 })).toBe("High")
    expect(savedOpportunityFitLabel({ winProbability: 0.1 })).toBe("Low")
    expect(savedOpportunityFitLabel({})).toBe("—")
  })

  it("capital/robotic revenue is 0 when the deal carries none", () => {
    const r = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      capitalRoboticRevenue: 0,
    })
    expect(r.capitalRoboticRevenue).toBe(0)
  })

  it("fit score stays within [0,1]", () => {
    const score = opportunityFitScore({
      priceChangePct: -0.9,
      shareGap: 1,
      expectedVolumeGrowthPct: 2,
      incumbent: 0,
    })
    expect(score).toBeGreaterThanOrEqual(0)
    expect(score).toBeLessThanOrEqual(1)
  })

  it("no divide-by-zero when ASP or addressable spend is 0", () => {
    const r = computeOpportunityEngine({
      ...DEFAULT_OPPORTUNITY_SCENARIO,
      currentAsp: 0,
      addressableSpend: 0,
    })
    expect(Number.isFinite(r.netUnitImpact)).toBe(true)
  })
})
