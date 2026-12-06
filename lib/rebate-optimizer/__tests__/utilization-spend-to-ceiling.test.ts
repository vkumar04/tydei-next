import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import {
  nonDollarThresholdNote,
  summarizeRebateUtilization,
} from "@/lib/rebate-optimizer/what-if"

const spendLadder = {
  currentRebate: 2_000,
  currentSpend: 100_000,
  topTierThreshold: 250_000,
  whatIf: {
    tiers: [
      { tierNumber: 1, spendMin: 0, rebateValue: 2, fixedRebateAmount: null },
      { tierNumber: 2, spendMin: 250_000, rebateValue: 4, fixedRebateAmount: null },
    ],
    method: "cumulative" as const,
    share: 1,
  },
}

const marketShare = {
  currentRebate: 5_000,
  currentSpend: 42,
  topTierThreshold: 65,
  whatIf: null,
}

const compliance = {
  currentRebate: 3_000,
  currentSpend: 0,
  topTierThreshold: 600_000,
  whatIf: null,
}

describe("summarizeRebateUtilization spend to reach the ceiling", () => {
  it("sums the gap only for spend-dollar ladders", () => {
    const summary = summarizeRebateUtilization([spendLadder, marketShare, compliance])
    expect(summary.spendToReachCeiling).toBe(150_000)
    expect(summary.nonDollarThresholdCount).toBe(2)
  })

  it("still counts every term in the rebate totals", () => {
    const summary = summarizeRebateUtilization([spendLadder, marketShare, compliance])
    expect(summary.actualRebate).toBe(10_000)
    expect(summary.maxPossibleRebate).toBeGreaterThanOrEqual(10_000)
  })

  it("reports no exclusions when every term is spend-tiered", () => {
    const summary = summarizeRebateUtilization([spendLadder])
    expect(summary.nonDollarThresholdCount).toBe(0)
    expect(summary.spendToReachCeiling).toBe(150_000)
  })

  it("never adds a percentage or unit gap into the dollar total", () => {
    expect(summarizeRebateUtilization([marketShare, compliance]).spendToReachCeiling).toBe(0)
  })
})

describe("nonDollarThresholdNote", () => {
  it("is silent when nothing was left out", () => {
    expect(nonDollarThresholdNote(0)).toBeNull()
  })

  it("names how many terms were left out", () => {
    expect(nonDollarThresholdNote(1)).toBe(
      "1 term with a market-share, compliance or unit threshold is not included.",
    )
    expect(nonDollarThresholdNote(3)).toBe(
      "3 terms with market-share, compliance or unit thresholds are not included.",
    )
  })

  it("is printed on the optimizer's utilization card", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/rebate-optimizer/rebate-utilization-summary.tsx"),
      "utf8",
    )
    expect(src).toContain("nonDollarThresholdNote(summary.nonDollarThresholdCount)")
  })
})
