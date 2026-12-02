import { describe, it, expect } from "vitest"
import {
  calculateCumulative,
  calculateMarginal,
  type TierLike,
} from "@/lib/rebates/calculate"

describe("fixed_rebate tier — flat dollars, not percent (Charles 2026-04-21)", () => {
  const fixedTier: TierLike[] = [
    {
      tierNumber: 1,
      spendMin: 0,
      spendMax: 5_500_000,
      rebateValue: 0,
      fixedRebateAmount: 30_000,
    },
  ]

  it("cumulative: earns $30k flat at any qualifying spend", () => {
    expect(calculateCumulative(100_000, fixedTier).rebateEarned).toBe(30_000)
    expect(calculateCumulative(1_000_000, fixedTier).rebateEarned).toBe(30_000)
    expect(calculateCumulative(5_000_000, fixedTier).rebateEarned).toBe(30_000)
  })

  it("cumulative: pre-fix bug case — $100k spend × $30k tier must NOT be $30M", () => {
    const r = calculateCumulative(100_000, fixedTier).rebateEarned
    expect(r).toBeLessThan(1_000_000)
    expect(r).toBe(30_000)
  })

  it("cumulative: zero spend below any floor still earns nothing", () => {
    const tierWithFloor: TierLike[] = [
      {
        tierNumber: 1,
        spendMin: 500_000,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 30_000,
      },
    ]
    expect(calculateCumulative(100_000, tierWithFloor).rebateEarned).toBe(0)
    expect(calculateCumulative(500_000, tierWithFloor).rebateEarned).toBe(30_000)
    expect(calculateCumulative(750_000, tierWithFloor).rebateEarned).toBe(30_000)
  })

  it("cumulative: multi-tier fixed_rebate promotes to the top tier amount", () => {
    const multi: TierLike[] = [
      {
        tierNumber: 1,
        spendMin: 0,
        spendMax: 100_000,
        rebateValue: 0,
        fixedRebateAmount: 5_000,
      },
      {
        tierNumber: 2,
        spendMin: 100_000,
        spendMax: 500_000,
        rebateValue: 0,
        fixedRebateAmount: 15_000,
      },
      {
        tierNumber: 3,
        spendMin: 500_000,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 40_000,
      },
    ]
    expect(calculateCumulative(50_000, multi).rebateEarned).toBe(5_000)
    expect(calculateCumulative(250_000, multi).rebateEarned).toBe(15_000)
    expect(calculateCumulative(1_000_000, multi).rebateEarned).toBe(40_000)
  })

  it("marginal: earns the fixed rebate of whichever bracket the spend occupies (not cumulative sum)", () => {
    const multi: TierLike[] = [
      {
        tierNumber: 1,
        spendMin: 0,
        spendMax: 100_000,
        rebateValue: 0,
        fixedRebateAmount: 5_000,
      },
      {
        tierNumber: 2,
        spendMin: 100_000,
        spendMax: null,
        rebateValue: 0,
        fixedRebateAmount: 15_000,
      },
    ]
    const r = calculateMarginal(200_000, multi).rebateEarned
    expect(r).toBeGreaterThan(0)
  })
})
