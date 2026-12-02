import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildThresholdOpportunity,
  THRESHOLD_PROJECTION_LABEL,
  type ThresholdOpenWindow,
} from "@/lib/rebate-optimizer/threshold-opportunities"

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

const asOf = new Date("2026-11-16T00:00:00Z")
const openWindow = (spend: number, overrides: Partial<ThresholdOpenWindow> = {}): ThresholdOpenWindow => ({
  qualifying: spend,
  paying: spend,
  quantity: 0,
  coverage: 1,
  latestSpendDate: spend > 0 ? "2026-11-15T00:00:00.000Z" : null,
  periodStart: "2026-10-01T00:00:00.000Z",
  periodEnd: "2026-12-31T23:59:59.999Z",
  ...overrides,
})

describe("buildThresholdOpportunity", () => {
  it("pays the fixed tier amounts when the open window has matched spend", () => {
    const opp = buildThresholdOpportunity({ contract, term, metricValue: 85, openWindow: openWindow(40_000), asOf })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(5_000)
    expect(opp.projectedCurrentRebatePerPeriod).toBe(5_000)
    expect(opp.projectedNextRebatePerPeriod).toBe(12_000)
    expect(opp.metricGap).toBe(5)
    expect(opp.projectedAnnualUplift).toBe((12_000 - 5_000) * 4)
  })

  it("at period start shows $0 earned so far but still projects the next tier's uplift", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term,
      metricValue: 85,
      openWindow: openWindow(0, { periodStart: "2026-11-01T00:00:00.000Z" }),
      asOf: new Date("2026-11-01T00:00:00Z"),
    })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(0)
    expect(opp.projectedCurrentRebatePerPeriod).toBe(5_000)
    expect(opp.projectedNextRebatePerPeriod).toBe(12_000)
    expect(opp.projectedAnnualUplift).toBe((12_000 - 5_000) * 4)
  })

  it("reads legacy percent_of_spend compliance tiers as dollars × 100, the same as the accrual writer", () => {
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
      openWindow: openWindow(1),
      asOf,
    })!
    expect(opp.currentTierNumber).toBe(2)
    expect(opp.currentRebatePerPeriod).toBe(12_000)
    expect(opp.nextTierNumber).toBeNull()
    expect(opp.projectedAnnualUplift).toBeNull()
  })

  it("pays a market-share percent_of_spend tier as rate × paid spend, not as raw × 100 dollars", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term: {
        ...term,
        termType: "market_share",
        tiers: [
          { tierNumber: 1, spendMin: 30, rebateValue: 0.02, rebateType: "percent_of_spend" },
          { tierNumber: 2, spendMin: 50, rebateValue: 0.05, rebateType: "percent_of_spend" },
        ],
      },
      metricValue: 40,
      openWindow: openWindow(46_000, { paying: 46_000 }),
      asOf,
    })!
    expect(opp.metric).toBe("currentMarketShare")
    expect(opp.currentRebatePerPeriod).toBeCloseTo(46_000 * 0.02, 9)
    const projectedSpend = 46_000 * (92 / 46)
    expect(opp.projectedCurrentRebatePerPeriod).toBeCloseTo(projectedSpend * 0.02, 2)
    expect(opp.projectedNextRebatePerPeriod).toBeCloseTo(projectedSpend * 0.05, 2)
    expect(opp.projectedAnnualUplift).toBeCloseTo(projectedSpend * 0.03 * 4, 2)
  })

  it("projects a market-share percent tier from the latest matched purchase, so a late import does not shrink it", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term: {
        ...term,
        termType: "market_share",
        tiers: [{ tierNumber: 1, spendMin: 30, rebateValue: 0.05, rebateType: "percent_of_spend" }],
      },
      metricValue: 40,
      openWindow: openWindow(30_000, { latestSpendDate: "2026-10-30T00:00:00.000Z" }),
      asOf,
    })!
    expect(opp.projectedCurrentRebatePerPeriod).toBeCloseTo(30_000 * (92 / 30) * 0.05, 2)
  })

  it("labels the next-tier amount as a projection", () => {
    expect(THRESHOLD_PROJECTION_LABEL).toBe("if spend lands this period")
    const card = readFileSync(
      join(__dirname, "..", "..", "..", "components/facility/rebate-optimizer/threshold-opportunities-card.tsx"),
      "utf8",
    )
    expect(card).toContain("THRESHOLD_PROJECTION_LABEL")
    expect(card).toContain("projectedAnnualUplift")
    expect(card).toContain("this period so far")
  })
})

describe("threshold payout has one implementation", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/contracts/recompute/threshold.ts",
    "lib/rebate-optimizer/threshold-opportunities.ts",
  ])("%s uses the shared threshold payout helpers", (p) => {
    expect(src(p)).toContain("thresholdTierPayout(")
    expect(src(p)).toContain("marketShareTierPeriodPayment(")
    expect(src(p)).not.toMatch(/function\s+\w*[Pp]ayout\w*\s*\(/)
  })

  it("the server action gates on the open window's matched spend", () => {
    const action = src("lib/actions/contracts/threshold-optimizer.ts")
    expect(action).toContain("loadTermOpenWindowSpend")
    expect(action).not.toMatch(/function\s+\w*[Pp]ayout\w*\s*\(/)
  })
})
