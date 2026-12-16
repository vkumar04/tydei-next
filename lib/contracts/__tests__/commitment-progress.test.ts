import { describe, it, expect } from "vitest"
import { calculateTierProgress } from "@/lib/contracts/tier-progress"
import type { TierLike } from "@/lib/rebates/calculate"
import {
  commitmentProgressView,
  commitmentSpendPeriodLabel,
} from "@/lib/contracts/commitment-progress"

const tiers: TierLike[] = [
  { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.02 },
  { tierNumber: 2, tierName: null, spendMin: 50000, spendMax: null, rebateValue: 0.03 },
]

const baselineTiers: TierLike[] = [
  { tierNumber: 1, tierName: "Bronze", spendMin: 4_000_000, spendMax: null, rebateValue: 0.02 },
  { tierNumber: 2, tierName: "Silver", spendMin: 6_000_000, spendMax: null, rebateValue: 0.03 },
]

describe("commitmentProgressView", () => {
  it("puts the bar, the headline and the caption on the same open-period spend", () => {
    const tierSpend = 11276.34
    const view = commitmentProgressView({
      tierSpend,
      periodLabel: "this period",
      tierProgress: calculateTierProgress(tierSpend, tiers),
    })
    expect(view.mode).toBe("next_tier")
    expect(view.barPct).toBe(23)
    expect(view.headline).toBe("Past baseline · 23% to Tier 2")
    expect(view.spendCaption).toBe("$11,276 of $50,000 this period to unlock Tier 2")
  })

  it("shows progress to the first tier when spend is below it", () => {
    const tierSpend = 3_806_683.55
    const view = commitmentProgressView({
      tierSpend,
      periodLabel: "this period",
      tierProgress: calculateTierProgress(tierSpend, baselineTiers),
    })
    expect(view.mode).toBe("baseline")
    expect(view.barPct).toBe(95)
    expect(view.headline).toBe("Spend Progress to Baseline")
    expect(view.spendCaption).toBe(
      "$3,806,684 of $4,000,000 this period to unlock the first rebate tier (Bronze)",
    )
  })

  it("reports the top tier without a spend caption", () => {
    const view = commitmentProgressView({
      tierSpend: 80000,
      periodLabel: "this period",
      tierProgress: calculateTierProgress(80000, tiers),
    })
    expect(view.mode).toBe("top")
    expect(view.barPct).toBe(100)
    expect(view.spendCaption).toBeNull()
  })
})

describe("commitmentSpendPeriodLabel", () => {
  it("names the open period, lifetime to date, and the trailing 12 months fallback", () => {
    expect(commitmentSpendPeriodLabel({ openWindow: true, evaluationPeriod: "quarterly" })).toBe(
      "this period",
    )
    expect(commitmentSpendPeriodLabel({ openWindow: true, evaluationPeriod: "lifetime" })).toBe(
      "to date",
    )
    expect(commitmentSpendPeriodLabel({ openWindow: false, evaluationPeriod: "annual" })).toBe(
      "in the last 12 months",
    )
  })
})
