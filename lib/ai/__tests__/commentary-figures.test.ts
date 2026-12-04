import { describe, expect, it } from "vitest"
import {
  AI_COMMENTARY_LABEL,
  dropUncomputedFigures,
  figureIsComputed,
  figuresIn,
  pctFigures,
  usdFigures,
} from "@/lib/ai/commentary-figures"
import {
  sanitizeVendorOpportunityInsights,
  vendorInsightComputedFigures,
  type VendorInsightSnapshot,
} from "@/lib/ai/analysis-insight-schemas"
import {
  REBATE_INSIGHT_FALLBACK_TITLE,
  sanitizeRebateInsights,
} from "@/lib/ai/rebate-optimizer-commentary"
import type {
  RebateInsightsInput,
  RebateInsightsResponse,
} from "@/lib/ai/rebate-optimizer-schemas"

describe("figuresIn", () => {
  it("reads dollar figures with scale words and suffixes", () => {
    expect(figuresIn("Grow from $3.0M to $4.2 million, plus $750K and $1,200.")).toEqual([
      { kind: "usd", value: 3_000_000 },
      { kind: "usd", value: 4_200_000 },
      { kind: "usd", value: 750_000 },
      { kind: "usd", value: 1_200 },
    ])
  })

  it("reads percent figures", () => {
    expect(figuresIn("A 12% cut and 40 percent share")).toEqual([
      { kind: "pct", value: 12 },
      { kind: "pct", value: 40 },
    ])
  })
})

describe("figureIsComputed", () => {
  const computed = [...usdFigures([1_000_000]), ...pctFigures([12.4])]
  it("accepts a rounded dollar figure within 5%", () => {
    expect(figureIsComputed({ kind: "usd", value: 1_040_000 }, computed)).toBe(true)
    expect(figureIsComputed({ kind: "usd", value: 1_100_000 }, computed)).toBe(false)
  })
  it("accepts a percent within 0.6 points", () => {
    expect(figureIsComputed({ kind: "pct", value: 12 }, computed)).toBe(true)
    expect(figureIsComputed({ kind: "pct", value: 15 }, computed)).toBe(false)
  })
})

describe("dropUncomputedFigures", () => {
  it("keeps sentences with no figures or only computed ones and drops the rest", () => {
    const text =
      "Revenue grows to $4.2M. That is a 65% win probability. Lead with financing."
    expect(dropUncomputedFigures(text, usdFigures([4_200_000]))).toBe(
      "Revenue grows to $4.2M. Lead with financing.",
    )
  })

  it("is labelled AI commentary", () => {
    expect(AI_COMMENTARY_LABEL).toBe("AI commentary")
  })
})

describe("sanitizeVendorOpportunityInsights", () => {
  const snapshot: VendorInsightSnapshot = {
    currentAsp: 1000,
    priceChangePct: -0.05,
    currentShare: 0.2,
    targetShare: 0.5,
    expectedVolumeGrowthPct: 0.1,
    addressableSpend: 10_000_000,
    currentRevenue: 2_000_000,
    targetRevenue: 5_500_000,
    incrementalRevenue: 3_500_000,
    netUnitImpact: 3700,
    territoryRecurringRevenue: 5_500_000,
    capitalRoboticRevenue: 0,
    opportunityFit: "medium",
    opportunityScoreOverall: 62,
    competitiveThreat: null,
  }

  it("treats the page's own inputs and outputs as computed", () => {
    const figures = vendorInsightComputedFigures(snapshot)
    expect(figureIsComputed({ kind: "usd", value: 3_500_000 }, figures)).toBe(true)
    expect(figureIsComputed({ kind: "pct", value: 50 }, figures)).toBe(true)
    expect(figureIsComputed({ kind: "pct", value: 30 }, figures)).toBe(true)
  })

  it("drops AI sentences that introduce a figure the page does not compute", () => {
    const out = sanitizeVendorOpportunityInsights(
      {
        opportunityScoreRead: "Revenue growth drives the score. Expect a 72% win rate.",
        fitRead: "Fit is medium.",
        competitiveThreat: "The incumbent holds $9M of spend.",
        recommendedAction: "Lead with the 50% commitment.",
        offerIdeas: ["Offer 4% rebate", "Bundle SPD financing"],
        offerRationale: "Moves revenue by $3.5M.",
      },
      snapshot,
    )
    expect(out.opportunityScoreRead).toBe("Revenue growth drives the score.")
    expect(out.fitRead).toBe("Fit is medium.")
    expect(out.competitiveThreat).toBe("")
    expect(out.recommendedAction).toBe("Lead with the 50% commitment.")
    expect(out.offerIdeas).toEqual(["Bundle SPD financing"])
    expect(out.offerRationale).toBe("Moves revenue by $3.5M.")
  })
})

describe("sanitizeRebateInsights", () => {
  const input: RebateInsightsInput = {
    facilityId: "f-1",
    opportunities: [
      {
        contractId: "c-1",
        contractName: "Spine",
        vendorName: "Acme",
        currentSpend: 400_000,
        nextTierNumber: 2,
        nextTierThreshold: 500_000,
        additionalRebate: 15_000,
      },
    ],
    alerts: [],
    recentSpend: [],
  }
  const response: RebateInsightsResponse = {
    facilityId: "f-1",
    generatedAt: "2026-12-01T00:00:00Z",
    insights: [
      {
        id: "push-spine",
        rank: 1,
        title: "Unlock $40K more on Spine",
        summary: "Spend $100K more to reach tier 2. That earns $15K.",
        rationale: "Tier 2 starts at $500K. Expect a 9% uplift.",
        impactDollars: 40_000,
        confidence: "high",
        actionType: "redirect_spend",
        citedContractIds: ["c-1"],
      },
    ],
    observations: ["Portfolio spend may rise $2M next year.", "Spine is close."],
  }

  const out = sanitizeRebateInsights(response, input)
  const insight = out.insights[0]!

  it("never carries the model's own dollar impact", () => {
    expect(insight.impactDollars).toBeNull()
  })

  it("drops uncomputed figures, keeps computed ones, and falls back to a neutral title", () => {
    expect(insight.title).toBe(REBATE_INSIGHT_FALLBACK_TITLE.redirect_spend)
    expect(insight.summary).toBe("Spend $100K more to reach tier 2. That earns $15K.")
    expect(insight.rationale).toBe("Tier 2 starts at $500K.")
    expect(out.observations).toEqual(["Spine is close."])
  })
})
