import { describe, it, expect } from "vitest"
import {
  buildOpportunityNarrative,
  buildFacilityProposalNarrative,
  facilityProposedPrice,
  type OpportunityNarrativeInput,
} from "@/lib/prospective-analysis/opportunity-narrative"

const scenario: OpportunityNarrativeInput["scenario"] = {
  division: "Ortho",
  facility: "Lighthouse Surgical Center",
  priceChangePct: -0.05,
  targetShare: 0.5,
  expectedVolumeGrowthPct: 0.1,
}

const engine: OpportunityNarrativeInput["engine"] = {
  fitBand: "high",
  currentRevenue: 3_000_000,
  targetRevenue: 4_200_000,
  incrementalRevenue: 1_200_000,
  territoryRecurringRevenue: 4_200_000,
  capitalRoboticRevenue: 750_000,
}

const score: OpportunityNarrativeInput["score"] = {
  overall: 71,
  fit: {
    band: "high",
    recommendedAction: "Add SPD financing",
  },
  recommendedOffer: {
    items: ["50% category commitment (your target share)", "Growth-tied rebate ladder"],
  },
}

const constructs: OpportunityNarrativeInput["constructs"] = [
  {
    productName: "Total Knee System",
    current: 3200,
    target: 2950,
    annualVolume: 120,
    rebatePercent: 3,
  },
  {
    productName: "Hip Stem",
    current: 2000,
    target: 1900,
    annualVolume: 80,
    rebatePercent: 2,
  },
]

describe("buildOpportunityNarrative", () => {
  describe("full-data deal (constructs + capital)", () => {
    const paragraphs = buildOpportunityNarrative({
      scenario,
      engine,
      score,
      constructs,
    })
    const text = paragraphs.join(" ")

    it("tells the story in order: who/where → deal → fit → offer", () => {
      expect(paragraphs).toHaveLength(4)
      expect(paragraphs[0]).toMatch(/Ortho is pitching Lighthouse Surgical Center/)
      expect(paragraphs[1]).toMatch(/proposed deal covers 2 products/)
      expect(paragraphs[2]).toMatch(/opportunity fit High/)
      expect(paragraphs[3]).toMatch(/scores 71\/100/)
    })

    it("has no facility financial snapshot paragraph", () => {
      expect(text).not.toMatch(/net revenue|EBITDA|DCF/)
    })

    it("states the scenario levers with repo formatting", () => {
      expect(paragraphs[0]).toContain("5.0% price cut")
      expect(paragraphs[0]).toContain("50.0% market share")
      expect(paragraphs[0]).toContain("10.0% expected volume growth")
    })

    it("summarizes the constructs: count, volume, target-vs-current, blended rebate", () => {
      expect(paragraphs[1]).toContain("200 units/yr")
      expect(paragraphs[1]).toContain("7.0% below current pricing")
      expect(paragraphs[1]).toContain("2.7% blended rebate")
    })

    it("states fit as a band, never a probability, and includes the capital sentence", () => {
      expect(paragraphs[2]).toContain("model estimate, not a probability")
      expect(paragraphs[2]).not.toMatch(/win probability/i)
      expect(paragraphs[2]).not.toMatch(/\d+\.\d%/)
      expect(paragraphs[2]).toContain("$3.0M to $4.2M (+$1.2M)")
      expect(paragraphs[2]).toContain(
        "$750.0K of capital / robotic revenue, which does not hit the territory number",
      )
    })

    it("closes with the score as a model estimate, the action and the offer, with no conversion percent", () => {
      expect(paragraphs[3]).toContain("(model estimate)")
      expect(paragraphs[3]).toContain("Recommended action: Add SPD financing.")
      expect(paragraphs[3]).toContain(
        "The recommended offer includes 50% category commitment (your target share), Growth-tied rebate ladder.",
      )
      expect(paragraphs[3]).not.toMatch(/conversion/)
      expect(text).not.toContain("undefined")
      expect(text).not.toContain("NaN")
    })
  })

  it("omits the capital sentence when the deal carries no capital revenue", () => {
    const paragraphs = buildOpportunityNarrative({
      scenario,
      engine: { ...engine, capitalRoboticRevenue: 0 },
      score,
      constructs,
    })
    expect(paragraphs[2]).toContain("opportunity fit")
    expect(paragraphs[2]).not.toMatch(/capital \/ robotic/)
  })

  it("omits the deal paragraph when there are no constructs", () => {
    const empties: OpportunityNarrativeInput["constructs"][] = [undefined, [], null]
    for (const empty of empties) {
      const paragraphs = buildOpportunityNarrative({
        scenario,
        engine,
        score,
        constructs: empty,
      })
      expect(paragraphs).toHaveLength(3)
      expect(paragraphs.join(" ")).not.toMatch(/proposed deal covers/)
    }
  })

  it("handles a price increase and a revenue decline honestly", () => {
    const paragraphs = buildOpportunityNarrative({
      scenario: { ...scenario, priceChangePct: 0.03 },
      engine: {
        ...engine,
        targetRevenue: 2_500_000,
        incrementalRevenue: -500_000,
        capitalRoboticRevenue: 0,
      },
      score,
    })
    expect(paragraphs[0]).toContain("3.0% price increase")
    expect(paragraphs[1]).toContain("(-$500.0K)")
    expect(paragraphs[1]).not.toContain("+-")
  })
})

describe("buildFacilityProposalNarrative", () => {
  it("tells the facility the offer story without any vendor-internal levers", () => {
    const paragraphs = buildFacilityProposalNarrative({
      scenario,
      constructs,
    })
    const all = paragraphs.join(" ")
    expect(all).toContain("Lighthouse Surgical Center")
    expect(all).toContain("5.0% below current levels")
    expect(all).toMatch(/annual savings/)
    expect(all).not.toMatch(/win probability/i)
    expect(all).not.toMatch(/score/i)
    expect(all).not.toMatch(/recommended (action|offer)/i)
    expect(all).not.toMatch(/floor/i)
    expect(all).not.toMatch(/margin/i)
    expect(all).not.toMatch(/territory/i)
  })

  it("names the share commitment and handles a no-construct scenario", () => {
    const paragraphs = buildFacilityProposalNarrative({
      scenario,
      constructs: [],
    })
    expect(paragraphs.join(" ")).toContain("50.0% category commitment")
    expect(paragraphs.length).toBe(2)
  })
})

describe("facilityProposedPrice", () => {
  it("presents the Ask (opening position) and falls back to Target", () => {
    expect(facilityProposedPrice({ target: 2950, ask: 3100 })).toBe(3100)
    expect(facilityProposedPrice({ target: 2950, ask: 0 })).toBe(2950)
    expect(facilityProposedPrice({ target: 2950 })).toBe(2950)
  })
})
