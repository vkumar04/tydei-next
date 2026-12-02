import { describe, expect, it } from "vitest"
import {
  pickThresholdMetric,
  isSpendDollarThresholdTermType,
  hasSpendDollarTierLadder,
} from "@/lib/contracts/tier-metric"

describe("pickThresholdMetric", () => {
  const metrics = {
    currentSpend: 1_234_567,
    currentMarketShare: 92.6,
    complianceRate: 78.2,
    currentVolume: 412,
  }

  it("market_share → currentMarketShare", () => {
    expect(pickThresholdMetric("market_share", metrics)).toBe(92.6)
  })

  it("compliance_rebate → complianceRate", () => {
    expect(pickThresholdMetric("compliance_rebate", metrics)).toBe(78.2)
  })

  it.each([
    "volume_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
    "po_rebate",
    "payment_rebate",
  ])("%s → currentVolume", (termType) => {
    expect(pickThresholdMetric(termType, metrics)).toBe(412)
  })

  it.each(["spend_rebate", "growth_rebate", "carve_out", "tie_in", "unknown_termtype"])(
    "%s → currentSpend (default)",
    (termType) => {
      expect(pickThresholdMetric(termType, metrics)).toBe(1_234_567)
    },
  )

  it("returns 0 when the relevant metric is null", () => {
    expect(
      pickThresholdMetric("market_share", { ...metrics, currentMarketShare: null }),
    ).toBe(0)
    expect(
      pickThresholdMetric("compliance_rebate", { ...metrics, complianceRate: null }),
    ).toBe(0)
    expect(
      pickThresholdMetric("volume_rebate", { ...metrics, currentVolume: null }),
    ).toBe(0)
  })
})

describe("isSpendDollarThresholdTermType", () => {
  it.each(["spend_rebate", "carve_out", "tie_in", "price_reduction", "unknown_termtype"])(
    "%s → spend-dollar threshold (true)",
    (termType) => {
      expect(isSpendDollarThresholdTermType(termType)).toBe(true)
    },
  )

  it.each([
    "market_share",
    "compliance_rebate",
    "volume_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
    "po_rebate",
    "payment_rebate",
  ])("%s → NOT spend-dollar threshold (false)", (termType) => {
    expect(isSpendDollarThresholdTermType(termType)).toBe(false)
  })

  it("mirrors pickThresholdMetric: false exactly when the metric is not currentSpend", () => {
    const probe = {
      currentSpend: 999,
      currentMarketShare: 1,
      complianceRate: 1,
      currentVolume: 1,
    }
    for (const tt of [
      "spend_rebate",
      "carve_out",
      "tie_in",
      "market_share",
      "compliance_rebate",
      "volume_rebate",
      "rebate_per_use",
      "capitated_pricing_rebate",
      "po_rebate",
      "payment_rebate",
    ]) {
      const usesSpend = pickThresholdMetric(tt, probe) === probe.currentSpend
      expect(isSpendDollarThresholdTermType(tt)).toBe(usesSpend)
    }
  })
})

describe("hasSpendDollarTierLadder", () => {
  const realLadder = [
    { rebateValue: 0.02 },
    { rebateValue: 0.04 },
  ]

  it("true for a spend_rebate term with a non-zero tier ladder", () => {
    expect(
      hasSpendDollarTierLadder({ termType: "spend_rebate", tiers: realLadder }),
    ).toBe(true)
  })

  it("false for a carve_out term even with a (placeholder) tier", () => {
    expect(
      hasSpendDollarTierLadder({
        termType: "carve_out",
        tiers: [{ rebateValue: 0 }],
      }),
    ).toBe(false)
    expect(
      hasSpendDollarTierLadder({ termType: "carve_out", tiers: realLadder }),
    ).toBe(false)
  })

  it("false for a tie_in term", () => {
    expect(
      hasSpendDollarTierLadder({ termType: "tie_in", tiers: realLadder }),
    ).toBe(false)
  })

  it("false for a market_share term (percent thresholds, not dollars)", () => {
    expect(
      hasSpendDollarTierLadder({
        termType: "market_share",
        tiers: [{ rebateValue: 0.03 }, { rebateValue: 0.05 }],
      }),
    ).toBe(false)
  })

  it("false for a spend term with only zero-value tiers", () => {
    expect(
      hasSpendDollarTierLadder({
        termType: "spend_rebate",
        tiers: [{ rebateValue: 0 }, { rebateValue: 0 }],
      }),
    ).toBe(false)
  })

  it("false for a spend term with no tiers", () => {
    expect(
      hasSpendDollarTierLadder({ termType: "spend_rebate", tiers: [] }),
    ).toBe(false)
  })
})
