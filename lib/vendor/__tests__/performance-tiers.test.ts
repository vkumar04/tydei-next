import { describe, expect, it } from "vitest"
import { aggregateTiersByName, isTierAchieved, performanceTierLabel } from "../performance-tiers"

describe("isTierAchieved", () => {
  it("treats a $0 entry tier as achieved", () => {
    expect(isTierAchieved(0, 0)).toBe(true)
    expect(isTierAchieved(0, 5_000)).toBe(true)
  })

  it("requires spend at or above a positive threshold", () => {
    expect(isTierAchieved(100_000, 99_999)).toBe(false)
    expect(isTierAchieved(100_000, 100_000)).toBe(true)
  })
})

describe("aggregateTiersByName", () => {
  it("marks a summed $0 tier achieved so the next goal is the first real threshold", () => {
    const tiers = aggregateTiersByName([
      {
        rebateTiers: [
          { tier: "Tier 1", threshold: 0, current: 0, rebateRate: 2, achieved: true },
          { tier: "Tier 2", threshold: 500_000, current: 0, rebateRate: 4, achieved: false },
        ],
      },
      {
        rebateTiers: [
          { tier: "Tier 1", threshold: 0, current: 0, rebateRate: 2, achieved: true },
        ],
      },
    ])
    expect(tiers.find((t) => t.tier === "Tier 1")?.achieved).toBe(true)
    expect(tiers.find((t) => !t.achieved)?.tier).toBe("Tier 2")
  })
})

describe("aggregateTiersByName across terms", () => {
  it("sums one tier across contracts but never two terms of the same contract", () => {
    const tiers = aggregateTiersByName([
      {
        rebateTiers: [
          { tier: "Tier 1", threshold: 825_000, current: 2_524_028.22, rebateRate: 1, achieved: true },
          { tier: "Tier 1", threshold: 5_300_000, current: 2_524_028.22, rebateRate: 2, achieved: false },
        ],
      },
      {
        rebateTiers: [
          { tier: "Tier 1", threshold: 1_000_000, current: 1_340_284.39, rebateRate: 2, achieved: true },
        ],
      },
    ])
    const tier1 = tiers.find((t) => t.tier === "Tier 1")
    expect(tier1?.current).toBeCloseTo(2_524_028.22 + 1_340_284.39, 2)
    expect(tier1?.threshold).toBe(825_000 + 1_000_000)
  })
})

describe("performanceTierLabel", () => {
  it("names the term when a contract has more than one spend ladder", () => {
    expect(performanceTierLabel({ tierName: null, tierNumber: 1 }, "General", 2)).toBe(
      "Tier 1 · General",
    )
    expect(performanceTierLabel({ tierName: "Gold", tierNumber: 3 }, "General", 1)).toBe("Gold")
  })
})
