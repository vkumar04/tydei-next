import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  monthsElapsedSince,
  openPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

const term = {
  id: "t-1",
  termType: "spend_rebate",
  rebateMethod: "cumulative",
  evaluationPeriod: "annual",
  effectiveStart: null,
  effectiveEnd: null,
  growthOnly: false,
  spendBaseline: null,
  tiers: [
    { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
    { tierNumber: 2, tierName: null, spendMin: 100_000, spendMax: null, rebateValue: 0.04, rebateType: "percent_of_spend" },
  ],
} as unknown as AccrualContract["terms"][number]

const state = {
  termId: "t-1",
  periodStart: "2026-01-01T00:00:00.000Z",
  periodEnd: "2026-12-31T23:59:59.999Z",
  qualifyingSpend: 60_000,
  payingSpend: 60_000,
  tierSpend: 60_000,
  share: 1,
  tierAchieved: 1,
  rebatePercent: 2,
  projected: 1_200,
}

describe("openPeriodTierProgress", () => {
  it("measures velocity over months elapsed in the open period, at least one", () => {
    expect(monthsElapsedSince(new Date("2026-01-01T00:00:00Z"), new Date("2026-01-02T00:00:00Z"))).toBe(1)
    expect(monthsElapsedSince(new Date("2026-01-01T00:00:00Z"), new Date("2026-07-01T00:00:00Z"))).toBe(6)
  })

  it("reports the open-period step and velocity", () => {
    const progress = openPeriodTierProgress(
      [term],
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-07-01T00:00:00Z"),
    )
    expect(progress).toMatchObject({
      tierSpend: 60_000,
      currentTier: 1,
      nextTierNumber: 2,
      nextTierThreshold: 100_000,
      spendGap: 40_000,
      additional: 2_800,
      monthlySpendRate: 10_000,
    })
  })

  it("reaches the next tier this period when the gap fits before the period end", () => {
    const progress = openPeriodTierProgress(
      [term],
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-07-01T00:00:00Z"),
    )!
    expect(progress.monthsToNextTier).toBeCloseTo(4, 9)
    expect(progress.reachableThisPeriod).toBe(true)
  })

  it("is not reachable this period when the gap at the current rate runs past the period end", () => {
    const progress = openPeriodTierProgress(
      [term],
      { projected: 1_200, headline: 1_200, terms: [{ ...state, tierSpend: 50_000, qualifyingSpend: 50_000, payingSpend: 50_000 }] },
      new Date("2026-11-01T00:00:00Z"),
    )!
    expect(progress.monthlySpendRate).toBeCloseTo(5_000, 9)
    expect(progress.monthsToNextTier).toBeCloseTo(10, 9)
    expect(progress.reachableThisPeriod).toBe(false)
  })

  it("is null when no ladder term has an open period", () => {
    expect(
      openPeriodTierProgress([term], { projected: 0, headline: null, terms: [] }, new Date()),
    ).toBeNull()
  })
})

describe("tier-progress surfaces read the open-period projection", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/alerts/synthesize-persist.ts",
    "lib/actions/vendor-reports/audit-trail.ts",
  ])("%s", (p) => {
    expect(src(p)).toContain("loadContractOpenPeriodProjection")
    expect(src(p)).toContain("openPeriodTierProgress")
    expect(src(p)).not.toContain("termScopedSpendWhere")
  })

  it("the vendor calculations tab no longer projects from trailing PO spend", () => {
    const tab = src("components/vendor/reports/hub/vendor-reports-calculations-tab.tsx")
    expect(tab).not.toContain("computeTierProgressProjection")
    expect(tab).not.toContain("totalEligibleSpend,")
    expect(tab).toContain("data?.openPeriod")
  })

  it("the vendor calculations tab says when the next tier is out of reach this period", () => {
    const tab = src("components/vendor/reports/hub/vendor-reports-calculations-tab.tsx")
    expect(tab).toContain("progress.reachableThisPeriod")
    expect(tab).toContain("is not reachable this period at the current rate")
    expect(tab).not.toContain("progress.spendGap / progress.monthlySpendRate")
  })
})
