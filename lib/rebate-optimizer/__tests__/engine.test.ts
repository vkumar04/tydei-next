import { describe, it, expect } from "vitest"
import type { RebateTier } from "@/lib/rebates/engine/types"
import {
  buildRebateOpportunities,
  classifyUrgency,
  computeROI,
  computeRebateUplift,
  computeTierGap,
  laterTierGaps,
  type RebateOpportunityContract,
  type VendorSpendMap,
} from "../engine"

function tier(
  tierNumber: number,
  thresholdMin: number,
  thresholdMax: number | null,
  rebateValue: number,
): RebateTier {
  return { tierNumber, thresholdMin, thresholdMax, rebateValue }
}

const T1 = tier(1, 0, 50_000, 2)
const T2 = tier(2, 50_000, 100_000, 4)
const T3 = tier(3, 100_000, null, 6)

function contract(overrides: Partial<RebateOpportunityContract> = {}): RebateOpportunityContract {
  return {
    contractId: "c1",
    contractName: "Test Contract",
    vendorId: "v1",
    vendorName: "Test Vendor",
    endDate: new Date("2026-12-31"),
    terms: [
      {
        termId: "t1",
        kind: "SPEND_REBATE",
        method: "CUMULATIVE",
        boundaryRule: "EXCLUSIVE",
        tiers: [T1, T2, T3],
      },
    ],
    ...overrides,
  }
}

function spendMap(entries: Array<[string, number]>): VendorSpendMap {
  return new Map(entries)
}

const NOW = new Date("2026-04-18")

describe("classifyUrgency", () => {
  it("HIGH when spendNeeded < $100K", () => {
    expect(classifyUrgency(99_999, 365)).toBe("HIGH")
  })

  it("HIGH when daysRemaining < 60 regardless of spend", () => {
    expect(classifyUrgency(1_000_000, 59)).toBe("HIGH")
  })

  it("MEDIUM when spendNeeded in [$100K, $250K) and daysRemaining >= 60", () => {
    expect(classifyUrgency(150_000, 180)).toBe("MEDIUM")
    expect(classifyUrgency(249_999, 60)).toBe("MEDIUM")
  })

  it("LOW when spendNeeded >= $250K and no time pressure", () => {
    expect(classifyUrgency(250_000, 365)).toBe("LOW")
    expect(classifyUrgency(1_000_000, null)).toBe("LOW")
  })

  it("treats null daysRemaining as no time pressure", () => {
    expect(classifyUrgency(300_000, null)).toBe("LOW")
    expect(classifyUrgency(50_000, null)).toBe("HIGH")
  })

  it("negative daysRemaining clamps to 0 (past-due contract is HIGH)", () => {
    expect(classifyUrgency(500_000, -10)).toBe("HIGH")
  })

  it("boundary — exactly $100K is MEDIUM, exactly 60 days is MEDIUM", () => {
    expect(classifyUrgency(100_000, 60)).toBe("MEDIUM")
  })
})

describe("computeROI", () => {
  it("returns additionalRebate / spendNeeded × 100", () => {
    expect(computeROI(2_000, 20_000)).toBe(10)
  })

  it("returns 0 when spendNeeded is 0 (avoid Infinity)", () => {
    expect(computeROI(1_000, 0)).toBe(0)
  })

  it("returns 0 when spendNeeded is negative", () => {
    expect(computeROI(1_000, -500)).toBe(0)
  })

  it("returns 0 on non-finite inputs", () => {
    expect(computeROI(NaN, 100)).toBe(0)
    expect(computeROI(100, Infinity)).toBe(0)
  })
})

describe("computeTierGap", () => {
  it("returns nextTier = null when at top tier", () => {
    const gap = computeTierGap(150_000, [T1, T2, T3], "EXCLUSIVE")
    expect(gap.currentTier?.tierNumber).toBe(3)
    expect(gap.nextTier).toBeNull()
    expect(gap.spendNeeded).toBe(Infinity)
  })

  it("returns spend distance to next threshold under EXCLUSIVE", () => {
    const gap = computeTierGap(30_000, [T1, T2, T3], "EXCLUSIVE")
    expect(gap.currentTier?.tierNumber).toBe(1)
    expect(gap.nextTier?.tierNumber).toBe(2)
    expect(gap.spendNeeded).toBe(20_000)
  })

  it("returns correct gap even when below the lowest tier", () => {
    const noZeroTier = [tier(1, 10_000, 50_000, 2), T2, T3]
    const gap = computeTierGap(5_000, noZeroTier, "EXCLUSIVE")
    expect(gap.currentTier).toBeNull()
    expect(gap.nextTier?.tierNumber).toBe(1)
    expect(gap.spendNeeded).toBe(5_000)
  })

  it("never returns negative spendNeeded", () => {
    const gap = computeTierGap(50_000, [T1, T2, T3], "INCLUSIVE")
    expect(gap.spendNeeded).toBeGreaterThanOrEqual(0)
  })

  it("empty tier ladder returns null tiers + Infinity gap", () => {
    const gap = computeTierGap(10_000, [], "EXCLUSIVE")
    expect(gap.currentTier).toBeNull()
    expect(gap.nextTier).toBeNull()
    expect(gap.spendNeeded).toBe(Infinity)
  })
})

describe("computeRebateUplift", () => {
  it("CUMULATIVE — uplift is the full-spend rate delta applied to new total", () => {
    const result = computeRebateUplift(30_000, 30_000, [T1, T2, T3], "CUMULATIVE", "EXCLUSIVE")
    expect(result.currentRebate).toBe(600)
    expect(result.projectedRebate).toBe(2_400)
    expect(result.additionalRebate).toBe(1_800)
  })

  it("MARGINAL — uplift stacks brackets", () => {
    const result = computeRebateUplift(30_000, 30_000, [T1, T2, T3], "MARGINAL", "EXCLUSIVE")
    expect(result.currentRebate).toBe(600)
    expect(result.projectedRebate).toBe(1_400)
    expect(result.additionalRebate).toBe(800)
  })

  it("additionalRebate is never negative (clamped)", () => {
    const result = computeRebateUplift(60_000, 0, [T1, T2, T3], "CUMULATIVE", "EXCLUSIVE")
    expect(result.additionalRebate).toBe(0)
  })
})

describe("buildRebateOpportunities", () => {
  it("happy path — returns sorted opportunities ranked by ROI descending", () => {
    const contracts: RebateOpportunityContract[] = [
      contract({ contractId: "low-roi", vendorId: "v-low" }),
      contract({ contractId: "high-roi", vendorId: "v-high" }),
    ]
    const spend = spendMap([
      ["v-low", 30_000],
      ["v-high", 95_000],
    ])

    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(2)
    expect(result.droppedContracts).toHaveLength(0)

    expect(result.opportunities[0]!.roi).toBeGreaterThan(
      result.opportunities[1]!.roi,
    )
    expect(result.opportunities[0]!.contractId).toBe("high-roi")
  })

  it("excludes tier-at-max contracts (no next tier)", () => {
    const contracts = [contract({ contractId: "maxed" })]
    const spend = spendMap([["v1", 200_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts).toHaveLength(1)
    expect(result.droppedContracts[0]!.reason).toBe("TIER_AT_MAX")
    expect(result.droppedContracts[0]!.contractId).toBe("maxed")
  })

  it("excludes zero-spend contracts", () => {
    const contracts = [contract({ contractId: "nospend" })]
    const spend = spendMap([])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts).toHaveLength(1)
    expect(result.droppedContracts[0]!.reason).toBe("ZERO_SPEND")
  })

  it("excludes contracts whose only terms are CARVE_OUT or PO_REBATE", () => {
    const contracts: RebateOpportunityContract[] = [
      contract({
        contractId: "carve-only",
        terms: [
          {
            termId: "t-carve",
            kind: "CARVE_OUT",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: [T1, T2],
          },
        ],
      }),
      contract({
        contractId: "po-only",
        terms: [
          {
            termId: "t-po",
            kind: "PO_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: [T1, T2],
          },
        ],
      }),
    ]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts).toHaveLength(2)
    expect(result.droppedContracts.every((d) => d.reason === "ONLY_CARVE_OUT_OR_PO_REBATE")).toBe(true)
  })

  it("includes a contract when it has SPEND_REBATE alongside CARVE_OUT", () => {
    const contracts: RebateOpportunityContract[] = [
      contract({
        contractId: "mixed",
        terms: [
          {
            termId: "t-carve",
            kind: "CARVE_OUT",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: [T1],
          },
          {
            termId: "t-spend",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: [T1, T2, T3],
          },
        ],
      }),
    ]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(1)
    expect(result.opportunities[0]!.termId).toBe("t-spend")
  })

  it("drops contracts with no terms at all", () => {
    const contracts = [contract({ terms: [] })]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts[0]!.reason).toBe("NO_REBATE_TERMS")
  })

  it("drops SPEND_REBATE contracts with empty tier ladder", () => {
    const contracts = [
      contract({
        terms: [
          {
            termId: "t-empty",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: [],
          },
        ],
      }),
    ]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts[0]!.reason).toBe("NO_TIERS")
  })

  it("daysRemaining reflects contract endDate vs injected now", () => {
    const contracts = [
      contract({
        contractId: "dated",
        endDate: new Date("2026-06-17"),
      }),
    ]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities).toHaveLength(1)
    expect(result.opportunities[0]!.daysRemaining).toBe(60)
  })

  it("daysRemaining is null when endDate is null", () => {
    const contracts = [contract({ endDate: null })]
    const spend = spendMap([["v1", 30_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities[0]!.daysRemaining).toBeNull()
  })

  it("urgency HIGH when contract is days-remaining-pressured", () => {
    const contracts = [
      contract({
        endDate: new Date("2026-05-18"),
      }),
    ]
    const spend = spendMap([["v1", 1_000]])
    const result = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(result.opportunities[0]!.urgency).toBe("HIGH")
  })

  it("output is deterministic — same inputs → same ordering", () => {
    const contracts: RebateOpportunityContract[] = [
      contract({ contractId: "a", vendorId: "va" }),
      contract({ contractId: "b", vendorId: "vb" }),
      contract({ contractId: "c", vendorId: "vc" }),
    ]
    const spend = spendMap([
      ["va", 30_000],
      ["vb", 30_000],
      ["vc", 30_000],
    ])

    const r1 = buildRebateOpportunities(contracts, spend, { now: NOW })
    const r2 = buildRebateOpportunities(contracts, spend, { now: NOW })

    expect(r1.opportunities.map((o) => o.contractId)).toEqual(
      r2.opportunities.map((o) => o.contractId),
    )
    expect(r1.opportunities.map((o) => o.contractId)).toEqual(["a", "b", "c"])
  })

  it("drops a contract whose next tier pays no additional rebate (paid share 0)", () => {
    const merit = [tier(1, 0, null, 10), tier(2, 1_500_000, null, 15), tier(3, 2_000_000, null, 20)]
    const contracts = [
      contract({
        contractId: "carved",
        spendTermId: "t1",
        terms: [
          {
            termId: "t1",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: merit,
            paidShare: 0,
          },
          { termId: "t2", kind: "CARVE_OUT", method: "CUMULATIVE", boundaryRule: "EXCLUSIVE", tiers: [] },
        ],
      }),
    ]
    const result = buildRebateOpportunities(
      contracts,
      spendMap([["contract:carved", 233_851.02]]),
      { now: NOW },
    )

    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts).toEqual([
      {
        contractId: "carved",
        contractName: "Test Contract",
        vendorName: "Test Vendor",
        reason: "NO_ADDITIONAL_REBATE",
      },
    ])
  })

  it("keeps the same ladder as an opportunity once some spend pays", () => {
    const merit = [tier(1, 0, null, 10), tier(2, 1_500_000, null, 15), tier(3, 2_000_000, null, 20)]
    const contracts = [
      contract({
        contractId: "partly-carved",
        spendTermId: "t1",
        terms: [
          {
            termId: "t1",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers: merit,
            paidShare: 0.5,
          },
        ],
      }),
    ]
    const result = buildRebateOpportunities(
      contracts,
      spendMap([["contract:partly-carved", 233_851.02]]),
      { now: NOW },
    )

    expect(result.droppedContracts).toHaveLength(0)
    expect(result.opportunities).toHaveLength(1)
    expect(result.opportunities[0]!.additionalRebate).toBeCloseTo(
      0.5 * (0.15 * 1_500_000 - 0.1 * 233_851.02),
      6,
    )
  })

  it("never lists an opportunity with a $0 additional rebate", () => {
    const flat = [tier(1, 0, null, 0), tier(2, 100_000, null, 0)]
    const contracts = [
      contract({
        contractId: "flat",
        terms: [
          { termId: "t1", kind: "SPEND_REBATE", method: "CUMULATIVE", boundaryRule: "EXCLUSIVE", tiers: flat },
        ],
      }),
      contract({ contractId: "real", vendorId: "v2" }),
    ]
    const result = buildRebateOpportunities(
      contracts,
      spendMap([
        ["v1", 10_000],
        ["v2", 30_000],
      ]),
      { now: NOW },
    )

    expect(result.opportunities.map((o) => o.contractId)).toEqual(["real"])
    expect(result.opportunities.every((o) => o.additionalRebate > 0)).toBe(true)
    expect(result.droppedContracts.map((d) => d.reason)).toEqual(["NO_ADDITIONAL_REBATE"])
  })

  describe("a later tier that pays more than a flat next tier", () => {
    const fixed = (
      tierNumber: number,
      thresholdMin: number,
      fixedRebateAmount: number,
    ): RebateTier => ({
      tierNumber,
      thresholdMin,
      thresholdMax: null,
      rebateValue: 0,
      fixedRebateAmount,
    })
    const ladder = [fixed(1, 0, 5_000), fixed(2, 100_000, 5_000), fixed(3, 200_000, 20_000), fixed(4, 300_000, 50_000)]
    const fixedContract = (tiers: RebateTier[], paidShare?: number) =>
      contract({
        contractId: "fixed",
        spendTermId: "t1",
        terms: [
          {
            termId: "t1",
            kind: "SPEND_REBATE",
            method: "CUMULATIVE",
            boundaryRule: "EXCLUSIVE",
            tiers,
            ...(paidShare === undefined ? {} : { paidShare }),
          },
        ],
      })

    it("keeps the opportunity and targets the first tier that adds payable rebate", () => {
      const result = buildRebateOpportunities(
        [fixedContract(ladder)],
        spendMap([["contract:fixed", 50_000]]),
        { now: NOW },
      )

      expect(result.droppedContracts).toEqual([])
      expect(result.opportunities).toHaveLength(1)
      const opp = result.opportunities[0]!
      expect(opp).toMatchObject({
        currentTierNumber: 1,
        nextTierNumber: 3,
        nextTierThreshold: 200_000,
        spendNeeded: 150_000,
      })
      expect(opp.additionalRebate).toBeCloseTo(opp.projectedRebate - opp.currentRebate, 9)
      expect(opp.additionalRebate).toBeGreaterThan(0)
      expect(opp.roi).toBeCloseTo((opp.additionalRebate / 150_000) * 100, 9)
      expect(opp.dip).toBeNull()
    })

    it("still targets the next tier when the next tier itself pays more", () => {
      const result = buildRebateOpportunities(
        [fixedContract(ladder)],
        spendMap([["contract:fixed", 150_000]]),
        { now: NOW },
      )
      expect(result.opportunities[0]).toMatchObject({
        currentTierNumber: 2,
        nextTierNumber: 3,
        spendNeeded: 50_000,
      })
    })

    it("skips a percent tier that pays less in total and targets the one after it", () => {
      const dip = [tier(1, 0, null, 5), tier(2, 100_000, null, 2), tier(3, 200_000, null, 6)]
      const result = buildRebateOpportunities(
        [fixedContract(dip)],
        spendMap([["contract:fixed", 60_000]]),
        { now: NOW },
      )
      expect(result.opportunities[0]).toMatchObject({
        nextTierNumber: 3,
        nextTierThreshold: 200_000,
        spendNeeded: 140_000,
      })
      expect(result.opportunities[0]!.additionalRebate).toBeCloseTo(200_000 * 0.06 - 60_000 * 0.05, 6)
      const noted = result.opportunities[0]!.dip
      expect(noted).toMatchObject({ tierNumber: 2, threshold: 100_000 })
      expect(noted!.payable).toBeCloseTo(100_000 * 0.02, 6)
      expect(noted!.shortfall).toBeCloseTo(60_000 * 0.05 - 100_000 * 0.02, 6)
    })

    it("drops the contract only when no later tier adds payable rebate", () => {
      const flat = [fixed(1, 0, 5_000), fixed(2, 100_000, 5_000), fixed(3, 200_000, 5_000)]
      const result = buildRebateOpportunities(
        [fixedContract(flat)],
        spendMap([["contract:fixed", 50_000]]),
        { now: NOW },
      )
      expect(result.opportunities).toEqual([])
      expect(result.droppedContracts.map((d) => d.reason)).toEqual(["NO_ADDITIONAL_REBATE"])
    })

    it("lists every tier from the next one up as a candidate", () => {
      expect(
        laterTierGaps(50_000, ladder, "EXCLUSIVE").map((g) => [
          g.nextTier?.tierNumber,
          g.spendNeeded,
        ]),
      ).toEqual([
        [2, 50_000],
        [3, 150_000],
        [4, 250_000],
      ])
      expect(laterTierGaps(400_000, ladder, "EXCLUSIVE")).toEqual([])
    })
  })
})
