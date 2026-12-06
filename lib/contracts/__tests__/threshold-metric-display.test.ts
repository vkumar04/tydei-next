import { describe, it, expect } from "vitest"
import {
  formatThresholdGap,
  formatThresholdMetric,
  thresholdMetricName,
  thresholdMetricNote,
  thresholdMetricUnit,
  UNTRACKED_VOLUME_THRESHOLD_NOTE,
} from "@/lib/contracts/threshold-metric-display"
import { NON_PERCENT_THRESHOLD_NOTE } from "@/lib/rebate-optimizer/threshold-opportunities"

describe("threshold metric display", () => {
  it("measures each term type in its own unit", () => {
    expect(thresholdMetricUnit("spend_rebate")).toBe("dollars")
    expect(thresholdMetricUnit("tie_in")).toBe("dollars")
    expect(thresholdMetricUnit("carve_out")).toBe("dollars")
    expect(thresholdMetricUnit("compliance_rebate")).toBe("percent")
    expect(thresholdMetricUnit("market_share")).toBe("percent")
    expect(thresholdMetricUnit("volume_rebate")).toBe("units")
    expect(thresholdMetricName("compliance_rebate")).toBe("compliance")
    expect(thresholdMetricName("market_share")).toBe("market share")
    expect(thresholdMetricName("spend_rebate")).toBe("spend")
  })

  it("formats values and gaps per unit", () => {
    expect(formatThresholdMetric("dollars", 1_500_000)).toBe("$1,500,000")
    expect(formatThresholdMetric("percent", 92.25)).toBe("92.3%")
    expect(formatThresholdGap("percent", 3)).toBe("3 pts")
    expect(formatThresholdGap("percent", -1)).toBe("0 pts")
    expect(formatThresholdGap("dollars", 10_000)).toBe("$10,000")
  })

  it("notes a percent term whose thresholds are not percentages, and no other", () => {
    expect(thresholdMetricNote("compliance_rebate", [0, 1_500_000])).toBe(NON_PERCENT_THRESHOLD_NOTE)
    expect(thresholdMetricNote("market_share", [0, 50, 65])).toBeNull()
    expect(thresholdMetricNote("spend_rebate", [0, 1_500_000])).toBeNull()
    expect(thresholdMetricNote("volume_rebate", [0, 200])).toBe(UNTRACKED_VOLUME_THRESHOLD_NOTE)
  })
})
