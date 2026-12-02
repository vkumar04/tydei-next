import { describe, it, expect } from "vitest"
import {
  calculateCumulative,
  calculateMarginal,
} from "@/lib/rebates/calculate"
import type { TierLike } from "@/lib/rebates/calculate"

describe("Charles W1.W-B2 — cumulative audit", () => {
  it("'3% × $100K + 5% × $20K = $4,000' is MARGINAL math (documentation)", () => {
    const tiers: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateValue: 3 },
      { tierNumber: 2, spendMin: 100_000, spendMax: null, rebateValue: 5 },
    ]
    expect(calculateMarginal(120_000, tiers).rebateEarned).toBe(4_000)
    expect(calculateCumulative(120_000, tiers).rebateEarned).toBe(6_000)
  })

  describe("BUG-terms-6 regression: all-zero spendMin tier selection", () => {
    const malformed: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 2 },
      { tierNumber: 2, spendMin: 0, spendMax: null, rebateValue: 3 },
      { tierNumber: 3, spendMin: 0, spendMax: null, rebateValue: 4 },
    ]

    it("zero spend stays on tier 1, NOT the last tier", () => {
      const r = calculateCumulative(0, malformed)
      expect(r.tierAchieved).toBe(1)
      expect(r.rebateEarned).toBe(0)
    })

    it("positive spend with ambiguous tiers still picks the lowest tierNumber", () => {
      const r = calculateCumulative(50_000, malformed)
      expect(r.tierAchieved).toBe(1)
      expect(r.rebateEarned).toBe(1_000)
    })
  })

  describe("correct cumulative tier selection (sane tier ladders)", () => {
    const sane: TierLike[] = [
      { tierNumber: 1, spendMin: 0, spendMax: 100_000, rebateValue: 3 },
      { tierNumber: 2, spendMin: 100_000, spendMax: 500_000, rebateValue: 5 },
      { tierNumber: 3, spendMin: 500_000, spendMax: null, rebateValue: 7 },
    ]

    it("spend below tier 1 floor: tier 1 (0)", () => {
      expect(calculateCumulative(0, sane).tierAchieved).toBe(1)
    })

    it("spend at tier-2 threshold promotes to tier 2", () => {
      const r = calculateCumulative(100_000, sane)
      expect(r.tierAchieved).toBe(2)
      expect(r.rebateEarned).toBe(5_000)
    })

    it("spend mid-range (tier 2)", () => {
      const r = calculateCumulative(250_000, sane)
      expect(r.tierAchieved).toBe(2)
      expect(r.rebateEarned).toBe(12_500)
    })

    it("spend above top threshold: tier 3", () => {
      const r = calculateCumulative(750_000, sane)
      expect(r.tierAchieved).toBe(3)
      expect(r.rebateEarned).toBe(52_500)
    })
  })

  describe("below-baseline behavior (Charles iMessage 2026-04-20)", () => {
    const qualifiedAnnual: TierLike[] = [
      { tierNumber: 1, spendMin: 5_300_000, spendMax: 5_500_000, rebateValue: 3 },
      { tierNumber: 2, spendMin: 5_500_000, spendMax: 6_000_000, rebateValue: 4 },
      { tierNumber: 3, spendMin: 6_000_000, spendMax: 99_999_999, rebateValue: 5 },
    ]

    it("spend below tier-1 spendMin earns zero rebate (Charles $1.5M / $5.3M case)", () => {
      const r = calculateCumulative(1_559_528, qualifiedAnnual)
      expect(r.tierAchieved).toBe(0)
      expect(r.rebatePercent).toBe(0)
      expect(r.rebateEarned).toBe(0)
    })

    it("zero spend with a non-zero tier-1 floor also earns zero", () => {
      const r = calculateCumulative(0, qualifiedAnnual)
      expect(r.tierAchieved).toBe(0)
      expect(r.rebateEarned).toBe(0)
    })

    it("spend at exactly tier-1 spendMin qualifies for tier 1", () => {
      const r = calculateCumulative(5_300_000, qualifiedAnnual)
      expect(r.tierAchieved).toBe(1)
      expect(r.rebatePercent).toBe(3)
      expect(r.rebateEarned).toBe(159_000)
    })

    it("spend between tier 1 and tier 2 stays on tier 1", () => {
      const r = calculateCumulative(5_400_000, qualifiedAnnual)
      expect(r.tierAchieved).toBe(1)
      expect(r.rebateEarned).toBe(162_000)
    })
  })
})
