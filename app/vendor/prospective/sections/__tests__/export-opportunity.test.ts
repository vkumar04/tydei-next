import { describe, it, expect } from "vitest"
import {
  buildOpportunityCsv,
  buildOpportunityPdfPayload,
  opportunityOutcomeRows,
  type ExportDealConstruct,
} from "@/app/vendor/prospective/sections/export-opportunity"
import {
  computeOpportunityEngine,
  DEFAULT_OPPORTUNITY_SCENARIO,
} from "@/lib/prospective-analysis/opportunity-engine"
import { computeVendorOpportunityScore } from "@/lib/prospective-analysis/vendor-opportunity-score"

const engine = computeOpportunityEngine({
  ...DEFAULT_OPPORTUNITY_SCENARIO,
  priceChangePct: -0.12,
  currentShare: 0.4,
  targetShare: 0.55,
  expectedVolumeGrowthPct: 0.1,
  incumbentStrength: 0.3,
  capitalRoboticRevenue: 750_000,
})
const score = computeVendorOpportunityScore({
  engine,
  rebateCostPct: 0.1,
  shareOfWalletGainPct: 0.15,
  competitiveDisplacementScore: 0,
  multiBuPenetrationScore: 0,
  technologyAdoptionScore: 80,
  competitiveThreat: "Incumbent supplier",
  hasCapital: true,
})
const scenario = {
  division: "Ortho",
  facility: "Lighthouse Surgical Center",
  priceChangePct: -0.12,
  targetShare: 0.55,
  expectedVolumeGrowthPct: 0.1,
}
const constructs: ExportDealConstruct[] = [
  {
    productName: "Total Knee System",
    current: 3200,
    floor: 2800,
    target: 2950,
    ask: 3100,
    annualVolume: 120,
    rebatePercent: 3,
  },
]

describe("opportunityOutcomeRows", () => {
  const rows = opportunityOutcomeRows(engine, score)
  const labels = rows.map(([label]) => label)

  it("prints the deterministic win probability as a percent", () => {
    expect(rows[0]?.[0]).toBe("Win probability")
    expect(rows[0]?.[1]).toMatch(/^\d+\.\d%$/)
  })

  it("prints the score, risk level and recommended action", () => {
    expect(labels).toContain("Opportunity score")
    expect(labels).toContain("Risk level")
    expect(labels).toContain("Recommended action")
  })

  it("leaves out blended market share, which equals the target slider", () => {
    expect(labels.join(" ")).not.toMatch(/blended market share/i)
  })
})

describe("buildOpportunityCsv", () => {
  const csv = buildOpportunityCsv(engine, score, scenario, constructs)

  it("has no facility current state section", () => {
    expect(csv).not.toMatch(/Facility Current State/)
    expect(csv).not.toMatch(/EBITDA|DCF/)
  })

  it("carries the win probability and the 90% conversion target", () => {
    expect(csv).toMatch(/Win probability/)
    expect(csv).toContain("Recommended Offer (target 90% conversion)")
  })

  it("lists all ten score dimensions with their weights", () => {
    for (const label of [
      "ASP Impact",
      "Revenue Growth",
      "Gross Margin Impact",
      "Net Unit Growth",
      "Rebate Cost",
      "Market Share Gain",
      "Share of Wallet Gain",
      "Competitive Displacement",
      "Multi-BU Penetration",
      "Technology Adoption",
    ]) {
      expect(csv).toContain(label)
    }
    expect(csv).toContain("Weight")
  })

  it("carries the screenshot offer items", () => {
    expect(csv).toMatch(/% TJA commitment/)
    expect(csv).toMatch(/% Sports commitment/)
    expect(csv).toContain("10% growth rebate")
    expect(csv).toContain("mymobility inclusion")
  })
})

describe("buildOpportunityPdfPayload", () => {
  const payload = buildOpportunityPdfPayload(engine, score, scenario, constructs)

  it("carries the win probability, risk level and conversion target", () => {
    expect(payload.engine.winProbability).toBeCloseTo(engine.winProbability)
    expect(payload.engine).not.toHaveProperty("blendedMarketShare")
    expect(payload.score.winProbability.probability).toBeCloseTo(
      engine.winProbability,
    )
    expect(payload.score.winProbability.riskLevel).toMatch(/Low|Medium|High/)
    expect(payload.score.recommendedOffer.targetConversionPct).toBe(90)
  })

  it("has no facility block", () => {
    expect(payload).not.toHaveProperty("facility")
  })

  it("leads with the narrative and states the win probability", () => {
    expect(payload.narrative[0]).toMatch(/Ortho is pitching Lighthouse Surgical Center/)
    const story = payload.narrative.join(" ")
    expect(story).toMatch(/puts win probability at \d+\.\d%/)
    expect(story).toMatch(/proposed deal covers 1 product/)
    expect(story).not.toMatch(/net revenue|EBITDA/)
  })

  it("carries the per-construct deal rows and defaults to [] when absent", () => {
    expect(payload.constructs).toHaveLength(1)
    expect(buildOpportunityPdfPayload(engine, score, scenario).constructs).toEqual([])
  })

  it("keeps vendor-internal figures out of the facility narrative", () => {
    const facing = buildOpportunityPdfPayload(engine, score, scenario, constructs, "facility")
    const story = facing.narrative.join(" ")
    expect(story).not.toMatch(/score|probability/i)
  })
})
