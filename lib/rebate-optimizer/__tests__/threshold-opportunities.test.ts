import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildThresholdOpportunity,
  isPercentThreshold,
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
const latestFeedDate = new Date("2026-11-15T00:00:00Z")
const openWindow = (spend: number, overrides: Partial<ThresholdOpenWindow> = {}): ThresholdOpenWindow => ({
  qualifying: spend,
  paying: spend,
  quantity: 0,
  coverage: 1,
  periodStart: "2026-10-01T00:00:00.000Z",
  periodEnd: "2026-12-31T23:59:59.999Z",
  ...overrides,
})

describe("buildThresholdOpportunity", () => {
  it("pays the fixed tier amounts when the open window has matched spend", () => {
    const opp = buildThresholdOpportunity({ contract, term, metricValue: 85, openWindow: openWindow(40_000), asOf, latestFeedDate })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(5_000)
    expect(opp.projectedCurrentRebatePerPeriod).toBe(5_000)
    expect(opp.projectedNextRebatePerPeriod).toBe(12_000)
    expect(opp.metricGap).toBe(5)
    expect(opp.projectedAnnualUplift).toBe((12_000 - 5_000) * 4)
  })

  it("at period start shows $0 earned so far and holds the projection as too early", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term,
      metricValue: 85,
      openWindow: openWindow(0, { periodStart: "2026-11-01T00:00:00.000Z" }),
      asOf: new Date("2026-11-01T00:00:00Z"),
      latestFeedDate: new Date("2026-10-31T00:00:00Z"),
    })!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebatePerPeriod).toBe(0)
    expect(opp.projectedCurrentRebatePerPeriod).toBeNull()
    expect(opp.projectedNextRebatePerPeriod).toBeNull()
    expect(opp.projectedAnnualUplift).toBeNull()
    expect(opp.projection).toMatchObject({ judgeable: false, unjudgeableReason: "too_early", daysElapsed: 0 })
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
      latestFeedDate,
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
      latestFeedDate,
    })!
    expect(opp.metric).toBe("currentMarketShare")
    expect(opp.currentRebatePerPeriod).toBeCloseTo(46_000 * 0.02, 9)
    const projectedSpend = 46_000 * (92 / 46)
    expect(opp.projectedCurrentRebatePerPeriod).toBeCloseTo(projectedSpend * 0.02, 2)
    expect(opp.projectedNextRebatePerPeriod).toBeCloseTo(projectedSpend * 0.05, 2)
    expect(opp.projectedAnnualUplift).toBeCloseTo(projectedSpend * 0.03 * 4, 2)
  })

  const msTerm = {
    ...term,
    termType: "market_share",
    tiers: [
      { tierNumber: 1, spendMin: 30, rebateValue: 0.02, rebateType: "percent_of_spend" },
      { tierNumber: 2, spendMin: 50, rebateValue: 0.05, rebateType: "percent_of_spend" },
    ],
  }

  it("does not project a single early purchase across the quarter: one $100k buy on Oct 1, viewed Oct 5", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term: msTerm,
      metricValue: 40,
      openWindow: openWindow(100_000),
      asOf: new Date("2026-10-05T00:00:00Z"),
      latestFeedDate: new Date("2026-10-04T00:00:00Z"),
    })!
    expect(opp.currentRebatePerPeriod).toBeCloseTo(100_000 * 0.02, 9)
    expect(opp.projectedAnnualUplift).toBeNull()
    expect(opp.projection.unjudgeableReason).toBe("too_early")
  })

  it("projects a sparse window through the newest feed day: one $100k buy on Oct 1, feed through Nov 30, viewed Dec 2", () => {
    const viewed = new Date("2026-12-02T00:00:00Z")
    const opp = buildThresholdOpportunity({
      contract,
      term: msTerm,
      metricValue: 40,
      openWindow: openWindow(100_000),
      asOf: viewed,
      latestFeedDate: new Date("2026-11-30T00:00:00Z"),
    })!
    const elapsed = 61
    const periodDays = 92 - 1 / 86_400_000
    const projectedSpend = 100_000 * (periodDays / elapsed)
    expect(opp.projection).toMatchObject({ judgeable: true, unjudgeableReason: null, daysElapsed: elapsed })
    expect(opp.projectedCurrentRebatePerPeriod).toBeCloseTo(projectedSpend * 0.02, 2)
    expect(opp.projectedAnnualUplift).toBeCloseTo(projectedSpend * 0.03 * 4, 2)
    expect(opp.projectedAnnualUplift!).toBeLessThan(20_000)
  })

  it("holds the projection when the facilities' whole COG feed is older than 14 days", () => {
    const opp = buildThresholdOpportunity({
      contract,
      term: msTerm,
      metricValue: 40,
      openWindow: openWindow(100_000),
      asOf: new Date("2026-12-02T00:00:00Z"),
      latestFeedDate: new Date("2026-11-10T00:00:00Z"),
    })!
    expect(opp.projectedAnnualUplift).toBeNull()
    expect(opp.projectedNextRebatePerPeriod).toBeNull()
    expect(opp.projection).toMatchObject({
      judgeable: false,
      unjudgeableReason: "data_stale",
      latestFeedDate: "2026-11-10T00:00:00.000Z",
    })
  })

  it("ends the projection window at the contract's expiration", () => {
    const opp = buildThresholdOpportunity({
      contract: { ...contract, expirationDate: new Date("2026-11-30T00:00:00Z") },
      term: msTerm,
      metricValue: 40,
      openWindow: openWindow(61_000),
      asOf: new Date("2026-11-01T00:00:00Z"),
      latestFeedDate: new Date("2026-10-31T00:00:00Z"),
    })!
    expect(opp.projection.periodDays).toBeCloseTo(61, 6)
    expect(opp.projectedCurrentRebatePerPeriod).toBeCloseTo(61_000 * (opp.projection.periodDays / 31) * 0.02, 2)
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
    expect(card).toContain("Waiting for recent purchase data to project Tier")
    expect(card).toContain("Too early in the open period to project Tier")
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
    const loader = src("lib/rebate-optimizer/threshold-opportunity-loader.ts")
    expect(action).toContain("loadContractThresholdOpportunities")
    expect(loader).toContain("loadTermOpenWindowSpend")
    for (const file of [action, loader]) expect(file).not.toMatch(/function\s+\w*[Pp]ayout\w*\s*\(/)
  })
})

describe("threshold display guard", () => {
  it("shows a threshold as a percent only when it is one", () => {
    expect(isPercentThreshold(0)).toBe(true)
    expect(isPercentThreshold(85)).toBe(true)
    expect(isPercentThreshold(100)).toBe(true)
    expect(isPercentThreshold(500_000)).toBe(false)
    expect(isPercentThreshold(-1)).toBe(false)
    expect(isPercentThreshold(Number.NaN)).toBe(false)
  })

  it("the card never prints a non-percent threshold with a % sign", () => {
    const card = readFileSync(
      join(process.cwd(), "components/facility/rebate-optimizer/threshold-opportunities-card.tsx"),
      "utf8",
    )
    expect(card).toContain("isPercentThreshold(row.nextTierThreshold)")
    expect(card).toMatch(/nextTierThreshold != null && thresholdIsPercent &&/)
    expect(card).toContain("{!thresholdIsPercent ? null : row.nextTierNumber != null && row.projection.judgeable")
  })
})
