import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { buildThresholdOpportunity } from "@/lib/rebate-optimizer/threshold-opportunities"

const contract = { id: "c-th", name: "Compliance Co", vendorName: "Vendor" }
const term = {
  id: "t-th",
  termName: "Compliance",
  termType: "compliance_rebate",
  evaluationPeriod: "quarterly",
  tiers: [
    { tierNumber: 1, spendMin: 80, rebateValue: 5_000, rebateType: "fixed_rebate" },
    { tierNumber: 2, spendMin: 90, rebateValue: 12_000, rebateType: "fixed_rebate" },
  ],
}

describe("buildThresholdOpportunity", () => {
  it("pays the fixed tier amounts when the open window has matched spend", () => {
    const opp = buildThresholdOpportunity({ contract, term, metricValue: 85, openWindowMatchedSpend: 40_000 })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(5_000)
    expect(opp.nextRebatePerPeriod).toBe(12_000)
    expect(opp.metricGap).toBe(5)
    expect(opp.annualUplift).toBe((12_000 - 5_000) * 4)
  })

  it("shows $0 per period and no uplift when the open window has no matched spend", () => {
    const opp = buildThresholdOpportunity({ contract, term, metricValue: 85, openWindowMatchedSpend: 0 })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(0)
    expect(opp.nextRebatePerPeriod).toBe(0)
    expect(opp.annualUplift).toBe(0)
  })

  it("reads legacy percent_of_spend threshold tiers as dollars × 100, the same as the accrual writer", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term: {
        ...term,
        tiers: [
          { tierNumber: 1, spendMin: 80, rebateValue: 50, rebateType: "percent_of_spend" },
          { tierNumber: 2, spendMin: 90, rebateValue: 120, rebateType: "percent_of_spend" },
        ],
      },
      metricValue: 95,
      openWindowMatchedSpend: 1,
    })!
    expect(opp.currentTierNumber).toBe(2)
    expect(opp.currentRebatePerPeriod).toBe(12_000)
    expect(opp.nextTierNumber).toBeNull()
  })
})

describe("threshold payout has one implementation", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/contracts/recompute/threshold.ts",
    "lib/rebate-optimizer/threshold-opportunities.ts",
  ])("%s uses thresholdTierPayout", (p) => {
    expect(src(p)).toContain("thresholdTierPayout(")
    expect(src(p)).not.toContain("function payoutForTier")
  })

  it("the server action gates on the open window's matched spend", () => {
    const action = src("lib/actions/contracts/threshold-optimizer.ts")
    expect(action).toContain("loadTermOpenWindowSpend")
    expect(action).not.toContain("function payoutForTier")
  })
})
