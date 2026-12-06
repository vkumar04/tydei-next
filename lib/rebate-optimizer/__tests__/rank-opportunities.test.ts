import { describe, it, expect } from "vitest"
import { rankOpportunities } from "@/lib/rebate-optimizer/rank-opportunities"
import {
  hasPayableStep,
  noPayableStepReason,
  opportunityStepKind,
} from "@/lib/rebate-optimizer/what-if"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer"

function opp(overrides: Partial<RebateOpportunity>): RebateOpportunity {
  return {
    contractId: "c-1",
    contractName: "Contract 1",
    vendorName: "Vendor 1",
    termId: "t-1",
    currentTier: 0,
    nextTier: 1,
    currentSpend: 0,
    thresholdUnit: "dollars",
    thresholdMetricName: "spend",
    currentMetricValue: 0,
    thresholdNote: null,
    nextTierThreshold: 100_000,
    spendGap: 100_000,
    projectedAdditionalRebate: 0,
    currentRebate: 0,
    percentToNextTier: 0,
    currentRebatePercent: 0,
    nextRebatePercent: 0,
    currentTierFixedAmount: null,
    nextTierFixedAmount: null,
    topTierRebatePercent: 0,
    contractProjected: null,
    topTierThreshold: 100_000,
    whatIf: null,
    dip: null,
    ...overrides,
  }
}

describe("rankOpportunities", () => {
  it("drops opportunities with projectedAdditionalRebate === 0", () => {
    const result = rankOpportunities([
      opp({ contractId: "zero-1", projectedAdditionalRebate: 0 }),
      opp({ contractId: "real", projectedAdditionalRebate: 5_000 }),
      opp({ contractId: "zero-2", projectedAdditionalRebate: 0 }),
    ])
    expect(result.map((o) => o.contractId)).toEqual(["real"])
  })

  it("drops opportunities with negative projectedAdditionalRebate", () => {
    const result = rankOpportunities([
      opp({ contractId: "neg", projectedAdditionalRebate: -100 }),
      opp({ contractId: "pos", projectedAdditionalRebate: 200 }),
    ])
    expect(result.map((o) => o.contractId)).toEqual(["pos"])
  })

  it("sorts remaining opportunities by projectedAdditionalRebate descending", () => {
    const result = rankOpportunities([
      opp({ contractId: "small", projectedAdditionalRebate: 100 }),
      opp({ contractId: "big", projectedAdditionalRebate: 10_000 }),
      opp({ contractId: "medium", projectedAdditionalRebate: 1_000 }),
    ])
    expect(result.map((o) => o.contractId)).toEqual(["big", "medium", "small"])
  })

  it("returns an empty array when all opportunities are zero-rebate", () => {
    const result = rankOpportunities([
      opp({ contractId: "z1", projectedAdditionalRebate: 0 }),
      opp({ contractId: "z2", projectedAdditionalRebate: 0 }),
    ])
    expect(result).toEqual([])
  })

  it("preserves the rest of the opportunity object on the surviving entries", () => {
    const input = opp({
      contractId: "keep",
      contractName: "Tie-In Contract",
      vendorName: "Stryker",
      currentSpend: 250_000,
      projectedAdditionalRebate: 7_500,
      percentToNextTier: 62,
    })
    const [out] = rankOpportunities([input])
    expect(out).toEqual(input)
  })

  it("does not mutate the input array", () => {
    const input = [
      opp({ contractId: "small", projectedAdditionalRebate: 100 }),
      opp({ contractId: "big", projectedAdditionalRebate: 10_000 }),
      opp({ contractId: "zero", projectedAdditionalRebate: 0 }),
    ]
    const snapshot = input.map((o) => o.contractId)
    rankOpportunities(input)
    expect(input.map((o) => o.contractId)).toEqual(snapshot)
  })
})

describe("opportunityStepKind", () => {
  it("is a payable step only when the next tier adds at least a cent", () => {
    expect(opportunityStepKind({ spendGap: 3_556_894.46, projectedAdditionalRebate: 216_706.83 })).toBe(
      "payable_step",
    )
    expect(opportunityStepKind({ spendGap: 1_266_148.98, projectedAdditionalRebate: 0 })).toBe(
      "no_payable_step",
    )
    expect(opportunityStepKind({ spendGap: 1_000, projectedAdditionalRebate: 0.004 })).toBe(
      "no_payable_step",
    )
    expect(opportunityStepKind({ spendGap: 0, projectedAdditionalRebate: 0 })).toBe("at_top_tier")
  })

  it("treats non-finite uplift as not payable", () => {
    expect(hasPayableStep(Number.NaN)).toBe(false)
    expect(hasPayableStep(Number.POSITIVE_INFINITY)).toBe(false)
    expect(hasPayableStep(0.01)).toBe(true)
  })

  it("keeps a carve-out-only term out of the ranked opportunities", () => {
    const ranked = rankOpportunities([
      opp({ contractId: "carved", spendGap: 1_266_148.98, projectedAdditionalRebate: 0 }),
      opp({ contractId: "at-top", spendGap: 0, projectedAdditionalRebate: 0, percentToNextTier: 100 }),
      opp({ contractId: "real", spendGap: 3_556_894.46, projectedAdditionalRebate: 216_706.83 }),
    ])
    expect(ranked.map((o) => o.contractId)).toEqual(["real"])
  })

  it("names the carve-out when the paid share is zero", () => {
    expect(
      noPayableStepReason({ tiers: [], method: "cumulative", share: 0 }),
    ).toContain("carve-out")
    expect(noPayableStepReason({ tiers: [], method: "cumulative", share: 1 })).not.toContain(
      "carve-out",
    )
    expect(noPayableStepReason(null)).not.toContain("carve-out")
  })
})

