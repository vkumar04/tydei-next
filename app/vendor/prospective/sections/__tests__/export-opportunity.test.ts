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
  OPPORTUNITY_FIT_CAPTION,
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
  targetShare: 0.55,
  rebateCostPct: null,
  shareOfWalletGainPct: 0.15,
  competitiveDisplacementScore: null,
  multiBuPenetrationScore: null,
  competitiveThreat: null,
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

  it("prints the fit as a band under the model-estimate caption", () => {
    expect(rows[0]).toEqual([OPPORTUNITY_FIT_CAPTION, "High"])
  })

  it("prints the score as a model estimate", () => {
    expect(labels).toContain("Opportunity score (model estimate)")
  })

  it("drops win probability and blended market share", () => {
    const joined = labels.join(" ")
    expect(joined).not.toMatch(/win probability/i)
    expect(joined).not.toMatch(/blended market share/i)
  })
})

describe("buildOpportunityCsv", () => {
  const csv = buildOpportunityCsv(engine, score, scenario, constructs)

  it("has no facility current state section and no conversion target", () => {
    expect(csv).not.toMatch(/Facility Current State/)
    expect(csv).not.toMatch(/EBITDA|DCF/)
    expect(csv).not.toMatch(/conversion/i)
    expect(csv).not.toMatch(/win probability/i)
  })

  it("labels the fit and the score as model estimates", () => {
    expect(csv).toContain(OPPORTUNITY_FIT_CAPTION)
    expect(csv).toContain("Vendor Opportunity Score (model estimate)")
  })

  it("lists only computed score dimensions", () => {
    expect(csv).not.toMatch(/ASP Impact|Gross Margin|Market Share Gain|Technology Adoption/)
    expect(csv).toContain("Revenue Growth")
  })

  it("carries the offer built from the vendor's target share", () => {
    expect(csv).toContain("55% category commitment (your target share)")
  })
})

describe("buildOpportunityPdfPayload", () => {
  const payload = buildOpportunityPdfPayload(engine, score, scenario, constructs)

  it("carries the fit band and the score without a probability", () => {
    expect(payload.engine.fitBand).toBe("high")
    expect(payload.engine).not.toHaveProperty("winProbability")
    expect(payload.engine).not.toHaveProperty("blendedMarketShare")
    expect(payload.score.fit.band).toBe("high")
    expect(payload.score.recommendedOffer).not.toHaveProperty("targetConversionPct")
  })

  it("has no facility block", () => {
    expect(payload).not.toHaveProperty("facility")
  })

  it("leads with the narrative and states fit as a model estimate", () => {
    expect(payload.narrative[0]).toMatch(/Ortho is pitching Lighthouse Surgical Center/)
    const story = payload.narrative.join(" ")
    expect(story).toMatch(/model estimate, not a probability/)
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
    expect(story).not.toMatch(/fit|score|probability/i)
  })
})
