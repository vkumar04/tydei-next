import { describe, it, expect, vi, beforeEach } from "vitest"

const optimizer = vi.hoisted(() => ({
  loaded: null as unknown,
  opportunities: [] as unknown[],
}))

vi.mock("@/lib/rebate-optimizer/facility-opportunities", () => ({
  loadFacilityOptimizerProjections: vi.fn(async () => optimizer.loaded),
  rebateOpportunitiesFromProjections: vi.fn(async () => optimizer.opportunities),
}))

import { loadFacilityAiOptimizationSuggestions } from "@/lib/ai/facility-optimization-suggestions"

const tier = (tierNumber: number, spendMin: number, rebateValue: number) => ({
  tierNumber,
  tierName: null,
  spendMin,
  spendMax: null,
  rebateValue,
  rebateType: "percent_of_spend",
})

const contract = {
  id: "c-mixed",
  name: "Mixed Terms Agreement",
  vendor: { name: "Arthrex" },
  terms: [
    { id: "t-spend", termName: "Spend rebate", termType: "spend_rebate", tiers: [tier(1, 100_000, 0.02), tier(2, 500_000, 0.03)] },
    { id: "t-share", termName: "Market share rebate", termType: "market_share", tiers: [tier(1, 40, 0.01), tier(2, 60, 0.02)] },
    { id: "t-volume", termName: "Volume rebate", termType: "volume_rebate", tiers: [tier(1, 100, 5), tier(2, 500, 10)] },
  ],
}

function opportunity(termId: string, overrides: Record<string, unknown>) {
  return {
    contractId: "c-mixed",
    contractName: "Mixed Terms Agreement",
    vendorName: "Arthrex",
    termId,
    currentTier: 1,
    nextTier: 2,
    currentSpend: 250_000,
    nextTierThreshold: 500_000,
    spendGap: 250_000,
    projectedAdditionalRebate: 5_000,
    currentRebate: 5_000,
    percentToNextTier: 50,
    currentRebatePercent: 2,
    nextRebatePercent: 3,
    currentTierFixedAmount: null,
    nextTierFixedAmount: null,
    topTierRebatePercent: 3,
    topTierThreshold: 500_000,
    contractProjected: 5_000,
    whatIf: null,
    dip: null,
    ...overrides,
  }
}

beforeEach(() => {
  optimizer.loaded = {
    asOf: new Date("2026-06-15T00:00:00Z"),
    contracts: [
      {
        contract,
        projection: {
          projected: 5_000,
          headline: 5_000,
          terms: [
            {
              termId: "t-spend",
              periodStart: "2026-01-01T00:00:00.000Z",
              periodEnd: "2026-12-31T23:59:59.999Z",
              qualifyingSpend: 250_000,
              payingSpend: 250_000,
              tierSpend: 250_000,
              share: 1,
              tierAchieved: 1,
              rebatePercent: 2,
              projected: 5_000,
              latestSpendDate: null,
            },
          ],
        },
      },
    ],
    failedContracts: [],
  }
})

describe("getOptimizationSuggestions only reports dollar spend ladders in dollars", () => {
  it("keeps the spend ladder as a dollar suggestion and lists market-share and volume terms with their unit", async () => {
    optimizer.opportunities = [
      opportunity("t-spend", {}),
      opportunity("t-share", {
        currentSpend: 250_000,
        nextTierThreshold: 60,
        spendGap: 15,
        projectedAdditionalRebate: 2_500,
      }),
      opportunity("t-volume", {
        currentSpend: 250_000,
        nextTierThreshold: 500,
        spendGap: 500,
        projectedAdditionalRebate: 1_000,
      }),
    ]

    const result = await loadFacilityAiOptimizationSuggestions("fac-1")

    expect(result.suggestions.map((s) => s.termId)).toEqual(["t-spend"])
    expect(result.suggestions[0]).toMatchObject({
      currentSpend: 250_000,
      spendToTargetTier: 250_000,
      targetTierThreshold: 500_000,
      periodStart: "2026-01-01",
    })
    expect(result.otherTieredTerms).toEqual([
      expect.objectContaining({ termId: "t-share", termType: "market_share", unit: "percent", targetTier: 2, targetTierThreshold: 60 }),
      expect.objectContaining({ termId: "t-volume", termType: "volume_rebate", unit: "units", targetTier: 2, targetTierThreshold: 500 }),
    ])
    for (const other of result.otherTieredTerms) {
      expect(other).not.toHaveProperty("currentSpend")
      expect(other).not.toHaveProperty("spendToTargetTier")
      expect(other).not.toHaveProperty("additionalRebateAtTargetTier")
    }
  })

  it("leaves out steps that add no payable rebate on every kind of term", async () => {
    optimizer.opportunities = [
      opportunity("t-spend", { projectedAdditionalRebate: 0 }),
      opportunity("t-share", { projectedAdditionalRebate: 0, nextTierThreshold: 60, spendGap: 15 }),
      opportunity("t-volume", { spendGap: 0 }),
    ]

    const result = await loadFacilityAiOptimizationSuggestions("fac-1")

    expect(result.suggestions).toEqual([])
    expect(result.otherTieredTerms).toEqual([])
  })
})
