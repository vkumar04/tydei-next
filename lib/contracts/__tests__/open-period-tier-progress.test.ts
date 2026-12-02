import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { openPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"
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

const contract = {
  effectiveDate: new Date("2026-01-01T00:00:00Z"),
  expirationDate: new Date("2027-12-31T00:00:00Z"),
  terms: [term],
}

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
  it("reports the open-period step and velocity per day elapsed, shown per 30 days", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-30T00:00:00Z"),
    )
    expect(progress).toMatchObject({
      tierSpend: 60_000,
      currentTier: 1,
      nextTierNumber: 2,
      nextTierThreshold: 100_000,
      spendGap: 40_000,
      additional: 2_800,
      daysElapsed: 180,
    })
    expect(progress!.monthlySpendRate).toBeCloseTo(10_000, 6)
  })

  it("reaches the next tier this period when the gap fits before the period end", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-30T00:00:00Z"),
    )!
    expect(progress.monthsToNextTier).toBeCloseTo(4, 9)
    expect(progress.reachableThisPeriod).toBe(true)
  })

  it("is not reachable this period when the gap at the current rate runs past the period end", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [{ ...state, tierSpend: 50_000, qualifyingSpend: 50_000, payingSpend: 50_000 }] },
      new Date("2026-11-01T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(304)
    expect(progress.monthlySpendRate).toBeCloseTo((50_000 / 304) * 30, 6)
    expect(progress.monthsToNextTier).toBeCloseTo(304 / 30, 6)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(false)
  })

  it("does not judge reach before a quarter of the period has elapsed", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 0, headline: null, terms: [{ ...state, tierSpend: 5_000, qualifyingSpend: 5_000, payingSpend: 5_000 }] },
      new Date("2026-02-01T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(31)
    expect(progress.reachJudgeable).toBe(false)
  })

  it("starts the reach window at the contract's effective date and ends it at its expiration", () => {
    const progress = openPeriodTierProgress(
      { ...contract, effectiveDate: new Date("2026-03-01T00:00:00Z"), expirationDate: new Date("2026-09-30T00:00:00Z") },
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-29T00:00:00Z"),
    )!
    expect(progress.periodStart).toBe("2026-03-01T00:00:00.000Z")
    expect(progress.periodEnd).toBe("2026-09-30T23:59:59.999Z")
    expect(progress.daysElapsed).toBe(120)
  })

  it("is null when no ladder term has an open period", () => {
    expect(
      openPeriodTierProgress(contract, { projected: 0, headline: null, terms: [] }, new Date()),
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
    expect(tab).toContain("progress.reachJudgeable")
    expect(tab).not.toContain("progress.spendGap / progress.monthlySpendRate")
  })
})
