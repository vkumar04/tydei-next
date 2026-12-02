import { describe, it, expect } from "vitest"
import {
  computeTierProgressProjection,
  type TierRow,
} from "../tier-progress-projection"

const threeTierLadder: TierRow[] = [
  {
    tierNumber: 1,
    tierName: "Tier 1",
    thresholdMin: 0,
    thresholdMax: 100_000,
    rebateValue: 2,
  },
  {
    tierNumber: 2,
    tierName: "Tier 2",
    thresholdMin: 100_000,
    thresholdMax: 250_000,
    rebateValue: 3,
  },
  {
    tierNumber: 3,
    tierName: "Tier 3",
    thresholdMin: 250_000,
    thresholdMax: null,
    rebateValue: 5,
  },
]

describe("computeTierProgressProjection", () => {
  it("computes next-tier projection for a mid-ladder facility", () => {
    const result = computeTierProgressProjection({
      currentSpend: 75_000,
      tiers: threeTierLadder,
      monthlySpendRate: 10_000,
    })

    expect(result.currentTierName).toBe("Tier 1")
    expect(result.currentTierRate).toBe(2)
    expect(result.nextTierName).toBe("Tier 2")
    expect(result.nextTierThreshold).toBe(100_000)
    expect(result.spendNeeded).toBe(25_000)
    expect(result.nextTierRate).toBe(3)
    expect(result.additionalRebateIfReached).toBe(250)
    expect(result.projection).toBe(
      "At current monthly rate of $10,000, Tier 2 reached in 2.5 months",
    )
  })

  it("returns all null next-* when at the top tier", () => {
    const result = computeTierProgressProjection({
      currentSpend: 400_000,
      tiers: threeTierLadder,
      monthlySpendRate: 20_000,
    })

    expect(result.currentTierName).toBe("Tier 3")
    expect(result.currentTierRate).toBe(5)
    expect(result.nextTierName).toBeNull()
    expect(result.nextTierThreshold).toBeNull()
    expect(result.spendNeeded).toBe(0)
    expect(result.nextTierRate).toBeNull()
    expect(result.additionalRebateIfReached).toBeNull()
    expect(result.projection).toBeNull()
  })

  it("labels below-lowest-threshold as 'Below Tier 1' with 0% rate", () => {
    const ladder: TierRow[] = threeTierLadder.map((t) => ({
      ...t,
      thresholdMin: t.thresholdMin + 50_000,
      thresholdMax:
        t.thresholdMax === null ? null : t.thresholdMax + 50_000,
    }))

    const result = computeTierProgressProjection({
      currentSpend: 10_000,
      tiers: ladder,
      monthlySpendRate: 5_000,
    })

    expect(result.currentTierName).toBe("Below Tier 1")
    expect(result.currentTierRate).toBe(0)
    expect(result.nextTierName).toBe("Tier 1")
    expect(result.nextTierThreshold).toBe(50_000)
    expect(result.spendNeeded).toBe(40_000)
    expect(result.additionalRebateIfReached).toBe(800)
    expect(result.projection).toBe(
      "At current monthly rate of $5,000, Tier 1 reached in 8.0 months",
    )
  })

  it("handles zero tiers: current tier 'No tier', everything zero/null", () => {
    const result = computeTierProgressProjection({
      currentSpend: 100_000,
      tiers: [],
      monthlySpendRate: 10_000,
    })

    expect(result.currentSpend).toBe(100_000)
    expect(result.currentTierName).toBe("No tier")
    expect(result.currentTierRate).toBe(0)
    expect(result.nextTierName).toBeNull()
    expect(result.nextTierThreshold).toBeNull()
    expect(result.spendNeeded).toBe(0)
    expect(result.nextTierRate).toBeNull()
    expect(result.additionalRebateIfReached).toBeNull()
    expect(result.projection).toBeNull()
  })

  it("returns null projection when monthly velocity is zero", () => {
    const result = computeTierProgressProjection({
      currentSpend: 75_000,
      tiers: threeTierLadder,
      monthlySpendRate: 0,
    })

    expect(result.spendNeeded).toBe(25_000)
    expect(result.additionalRebateIfReached).toBe(250)
    expect(result.projection).toBeNull()
  })

  it("formats projection string at an exact boundary as 0.0 months", () => {
    const result = computeTierProgressProjection({
      currentSpend: 100_000,
      tiers: threeTierLadder,
      monthlySpendRate: 150_000,
    })
    expect(result.currentTierName).toBe("Tier 2")
    expect(result.spendNeeded).toBe(150_000)
    expect(result.projection).toBe(
      "At current monthly rate of $150,000, Tier 3 reached in 1.0 months",
    )
  })

  it("computes additionalRebateIfReached correctly across a larger gap", () => {
    const result = computeTierProgressProjection({
      currentSpend: 120_000,
      tiers: threeTierLadder,
      monthlySpendRate: 26_000,
    })

    expect(result.currentTierName).toBe("Tier 2")
    expect(result.currentTierRate).toBe(3)
    expect(result.nextTierName).toBe("Tier 3")
    expect(result.spendNeeded).toBe(130_000)
    expect(result.additionalRebateIfReached).toBe(2_600)
    expect(result.projection).toBe(
      "At current monthly rate of $26,000, Tier 3 reached in 5.0 months",
    )
  })

  it("falls back to 'Tier N' when tierName is null/undefined", () => {
    const ladder: TierRow[] = [
      { tierNumber: 1, tierName: null, thresholdMin: 0, thresholdMax: 100_000, rebateValue: 2 },
      { tierNumber: 2, thresholdMin: 100_000, thresholdMax: null, rebateValue: 4 },
    ]
    const result = computeTierProgressProjection({
      currentSpend: 50_000,
      tiers: ladder,
      monthlySpendRate: 10_000,
    })
    expect(result.currentTierName).toBe("Tier 1")
    expect(result.nextTierName).toBe("Tier 2")
    expect(result.projection).toBe(
      "At current monthly rate of $10,000, Tier 2 reached in 5.0 months",
    )
  })

  it("preserves custom tier names when provided", () => {
    const ladder: TierRow[] = [
      {
        tierNumber: 1,
        tierName: "Bronze",
        thresholdMin: 0,
        thresholdMax: 100_000,
        rebateValue: 2,
      },
      {
        tierNumber: 2,
        tierName: "Silver",
        thresholdMin: 100_000,
        thresholdMax: 250_000,
        rebateValue: 3,
      },
      {
        tierNumber: 3,
        tierName: "Gold",
        thresholdMin: 250_000,
        thresholdMax: null,
        rebateValue: 5,
      },
    ]
    const result = computeTierProgressProjection({
      currentSpend: 50_000,
      tiers: ladder,
      monthlySpendRate: 10_000,
    })
    expect(result.currentTierName).toBe("Bronze")
    expect(result.nextTierName).toBe("Silver")
    expect(result.projection).toBe(
      "At current monthly rate of $10,000, Silver reached in 5.0 months",
    )
  })

  it("returns null projection on negative velocity (declining spend)", () => {
    const result = computeTierProgressProjection({
      currentSpend: 75_000,
      tiers: threeTierLadder,
      monthlySpendRate: -5_000,
    })
    expect(result.spendNeeded).toBe(25_000)
    expect(result.additionalRebateIfReached).toBe(250)
    expect(result.projection).toBeNull()
  })

  it("promotes to next tier when currentSpend equals nextTier.thresholdMin exactly", () => {
    const result = computeTierProgressProjection({
      currentSpend: 100_000,
      tiers: threeTierLadder,
      monthlySpendRate: 10_000,
    })
    expect(result.currentTierName).toBe("Tier 2")
    expect(result.currentTierRate).toBe(3)
    expect(result.nextTierName).toBe("Tier 3")
    expect(result.nextTierThreshold).toBe(250_000)
    expect(result.spendNeeded).toBe(150_000)
  })

  it("sorts unordered tier input before locating current tier", () => {
    const scrambled: TierRow[] = [
      threeTierLadder[2],
      threeTierLadder[0],
      threeTierLadder[1],
    ]
    const result = computeTierProgressProjection({
      currentSpend: 75_000,
      tiers: scrambled,
      monthlySpendRate: 10_000,
    })
    expect(result.currentTierName).toBe("Tier 1")
    expect(result.nextTierName).toBe("Tier 2")
    expect(result.spendNeeded).toBe(25_000)
  })

  it("formats velocity with thousands separators and no cents", () => {
    const result = computeTierProgressProjection({
      currentSpend: 50_000,
      tiers: threeTierLadder,
      monthlySpendRate: 12_345.67,
    })
    expect(result.projection).toContain("$12,346")
    expect(result.projection).not.toContain(".67")
  })
})
