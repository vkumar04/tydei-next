import { describe, expect, it } from "vitest"
import { aggregateTiersByName, isTierAchieved } from "../performance-tiers"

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
      { tier: "Tier 1", threshold: 0, current: 0, rebateRate: 2, achieved: true },
      { tier: "Tier 1", threshold: 0, current: 0, rebateRate: 2, achieved: true },
      { tier: "Tier 2", threshold: 500_000, current: 0, rebateRate: 4, achieved: false },
    ])
    expect(tiers.find((t) => t.tier === "Tier 1")?.achieved).toBe(true)
    expect(tiers.find((t) => !t.achieved)?.tier).toBe("Tier 2")
  })
})
