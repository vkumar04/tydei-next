import { describe, expect, it } from "vitest"
import {
  AI_COMMENTARY_LABEL,
  dropUncomputedFigures,
  figureIsComputed,
  figuresIn,
  mentionsProbability,
  pctFigures,
  sentenceIsAllowed,
  spelledNumbersToDigits,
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

describe("commentary probe — every banned figure shape", () => {
  const computed = [
    ...usdFigures([2_500_000, 500_000, 4_200_000]),
    ...pctFigures([60, 0, 12.4]),
  ]

  it.each([
    ["Win probability is 60%.", "a computed figure next to a probability word"],
    ["The odds are 60 percent.", "odds"],
    ["There is a 0.6 probability of closing.", "a bare probability"],
    ["Expect a 3 in 5 chance.", "N in M chance"],
    ["Conversion should reach 60%.", "conversion"],
    ["Likelihood is high at sixty percent.", "spelled number near likelihood"],
    ["We are likely to convert half the volume.", "half near likely"],
    ["Revenue could hit 7m dollars.", "m suffix with a currency word"],
    ["Revenue could hit USD 7mm.", "mm suffix with a currency code"],
    ["Revenue could hit $900k.", "k suffix with a dollar sign"],
    ["Revenue could hit 3bn.", "bn suffix"],
    ["Revenue could hit 9 million.", "million"],
    ["Revenue could hit 40 thousand.", "thousand"],
    ["That is 70,000 dollars.", "dollars"],
    ["That is USD 3,100,000.", "USD code"],
    ["That is €50,000.", "euro sign"],
    ["That is $.7 million.", "leading-dot amount"],
    ["Share rises 15 percent.", "percent"],
    ["Share rises 3 percentage points.", "percentage points"],
    ["Share rises 3pp.", "pp"],
    ["Share rises 3 pct.", "pct"],
    ["Pricing drops 40 bps.", "bps"],
    ["Pricing drops 40 basis points.", "basis points"],
    ["There is a 7 in 10 chance of renewal.", "N in 10 followed by chance"],
    ["The odds are 70 in 100.", "N in 100 preceded by odds"],
    ["Spend reaches 1,200,000 next year.", "bare number of a million or more with separators"],
    ["Share rises 15 per cent.", "per cent"],
    ["Share rises 15％.", "fullwidth percent sign"],
    ["Share rises 3 points.", "points after a number"],
    ["Spine could take two-thirds of the volume.", "two-thirds"],
    ["Spine could take a third of the volume.", "a third of"],
    ["Spine volume could double next year.", "double"],
    ["Spine volume could triple next year.", "triple"],
    ["Expect a 3x return.", "a multiplier"],
    ["That is a million dollars.", "a million dollars"],
    ["Share lands between 5 and 8 percent.", "between X and Y percent"],
    ["Share lands between 60 and 75 percent.", "between X and Y with one end computed"],
    ["Share rises twenty-five percent.", "spelled number with percent"],
    ["Revenue could hit two million.", "spelled number with scale"],
    ["Revenue could hit one hundred thousand.", "one hundred thousand"],
    ["Revenue could hit half a billion.", "half a billion"],
    ["Expect a 5-8% lift.", "range whose ends are not computed"],
    ["Expect a 60-8% lift.", "range whose upper end is not computed"],
    ["Expect a 12 to 30% lift.", "range with to"],
    ["Expect a $2.5M-$9M swing.", "money range"],
    ["Rebate cost is 0.6%.", "0.6% against a computed 0%"],
    ["Share is 13.5%.", "outside 7.5% of a computed 12.4%"],
  ])("drops: %s (%s)", (sentence) => {
    expect(sentenceIsAllowed(sentence, computed)).toBe(false)
  })

  it.each([
    ["Revenue reaches $2.5M.", "a computed dollar figure"],
    ["Revenue reaches 2.5 million dollars.", "a computed figure in words"],
    ["Target share is 60%.", "a computed percent with no probability word"],
    ["Target share is 60-60%.", "a range whose ends are both computed"],
    ["Rebate cost is 0%.", "an exact computed zero"],
    ["Share is 12%.", "rounded within tolerance"],
    ["No one supplier dominates the category.", "pronoun one"],
    ["Lead with SPD financing.", "no figures"],
    ["Move to tier 2 on the Spine contract.", "a tier number"],
    ["Use 3.5 mm cortical screws on the trauma trays.", "mm as a length, no currency cue"],
    ["Stock 5 K-wires per tray.", "K-wires, no currency cue"],
    ["Reaching Tier 2 is likely.", "a tier number next to likely"],
    ["One likely driver is trauma volume.", "the word one next to likely"],
    ["This is a win-win across 2 contracts.", "a count next to win"],
    ["Tier 3 in 10 days is within reach.", "N in 10 with no chance or odds word"],
    ["Revenue reaches 2,500,000.", "a computed bare amount with separators"],
    ["Share lands between 60 and 60 percent.", "both ends computed"],
    ["Double-check the Spine pricing file.", "double-check is not a multiplier"],
  ])("keeps: %s (%s)", (sentence) => {
    expect(sentenceIsAllowed(sentence, computed)).toBe(true)
  })

  it("drops a sentence naming win probability when the sentence before it has a figure", () => {
    expect(
      dropUncomputedFigures("Target share is 60%. That is the win probability.", computed),
    ).toBe("Target share is 60%.")
    expect(
      dropUncomputedFigures("Lead with SPD financing. Win probability depends on the bid.", computed),
    ).toBe("Lead with SPD financing. Win probability depends on the bid.")
  })

  it("converts spelled-out numbers from one to one hundred and half", () => {
    expect(spelledNumbersToDigits("one two nineteen twenty ninety-nine one hundred half")).toBe(
      "1 2 19 20 99 100 0.5",
    )
  })

  it("reads both ends of a range", () => {
    expect(figuresIn("a 5-8% lift")).toEqual([
      { kind: "pct", value: 5 },
      { kind: "pct", value: 8 },
    ])
    expect(figuresIn("a 5 to 8 percent lift")).toEqual([
      { kind: "pct", value: 5 },
      { kind: "pct", value: 8 },
    ])
  })

  it("flags a number next to a probability word even when it matches a computed figure", () => {
    expect(mentionsProbability("Win probability is 60%.")).toBe(true)
    expect(mentionsProbability("Target share is 60%.")).toBe(false)
  })

  it("makes the percent tolerance relative for small values", () => {
    expect(figureIsComputed({ kind: "pct", value: 0.6 }, pctFigures([0]))).toBe(false)
    expect(figureIsComputed({ kind: "pct", value: 0.04 }, pctFigures([0]))).toBe(true)
    expect(figureIsComputed({ kind: "pct", value: 3.5 }, pctFigures([3.46]))).toBe(true)
    expect(figureIsComputed({ kind: "pct", value: 4 }, pctFigures([3]))).toBe(false)
    expect(figureIsComputed({ kind: "pct", value: 3.3 }, pctFigures([3]))).toBe(false)
    expect(figureIsComputed({ kind: "pct", value: 3.2 }, pctFigures([3]))).toBe(true)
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
  const withInvented: RebateInsightsResponse = {
    ...response,
    insights: [
      {
        ...response.insights[0]!,
        id: "invented",
        rank: 1,
        summary: "This is worth $90K.",
        rationale: "There is a 70% chance it lands.",
      },
      { ...response.insights[0]!, rank: 2 },
    ],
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

  it("drops a card whose summary and rationale are both stripped, and re-ranks the rest", () => {
    const cleaned = sanitizeRebateInsights(withInvented, input)
    expect(cleaned.insights.map((i) => i.id)).toEqual(["push-spine"])
    expect(cleaned.insights[0]!.rank).toBe(1)
  })
})
