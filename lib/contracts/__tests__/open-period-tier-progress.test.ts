import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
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
  latestSpendDate: "2026-11-30T00:00:00.000Z",
}

describe("openPeriodTierProgress", () => {
  it("reports the open-period step and velocity per day elapsed, shown per 30 days", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-30T00:00:00Z"),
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
      new Date("2026-11-01T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(304)
    expect(progress.monthlySpendRate).toBeCloseTo((50_000 / 304) * 30, 6)
    expect(progress.monthsToNextTier).toBeCloseTo(304 / 30, 6)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(false)
  })

  it("does not judge an annual window's reach before 30 days have elapsed", () => {
    const early = openPeriodTierProgress(
      contract,
      { projected: 0, headline: null, terms: [{ ...state, tierSpend: 5_000, qualifyingSpend: 5_000, payingSpend: 5_000 }] },
      new Date("2026-01-25T00:00:00Z"),
      new Date("2026-01-25T00:00:00Z"),
    )!
    expect(early.daysElapsed).toBe(24)
    expect(early.reachJudgeable).toBe(false)
    expect(early.reachUnjudgeableReason).toBe("too_early")

    const judged = openPeriodTierProgress(
      contract,
      { projected: 0, headline: null, terms: [{ ...state, tierSpend: 5_000, qualifyingSpend: 5_000, payingSpend: 5_000 }] },
      new Date("2026-01-31T00:00:00Z"),
      new Date("2026-01-31T00:00:00Z"),
    )!
    expect(judged.daysElapsed).toBe(30)
    expect(judged.reachJudgeable).toBe(true)
    expect(judged.reachUnjudgeableReason).toBeNull()
  })

  it("measures the daily rate through the newest facility feed day, however old the contract's last purchase", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [{ ...state, latestSpendDate: "2026-05-01T00:00:00.000Z" }] },
      new Date("2026-06-30T00:00:00Z"),
      new Date("2026-06-28T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(179)
    expect(progress.monthlySpendRate).toBeCloseTo((60_000 / 179) * 30, 6)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.latestSpendDate).toBe("2026-05-01T00:00:00.000Z")
    expect(progress.latestFeedDate).toBe("2026-06-28T00:00:00.000Z")
  })

  it("does not judge reach when the facilities' newest COG row is more than 14 days old", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-30T00:00:00Z"),
      new Date("2026-06-01T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(152)
    expect(progress.reachJudgeable).toBe(false)
    expect(progress.reachUnjudgeableReason).toBe("data_stale")
  })

  it("judges an open window with no matched purchases when the facility feed is current", () => {
    const dormant = { ...state, tierSpend: 0, qualifyingSpend: 0, payingSpend: 0, latestSpendDate: null }
    const progress = openPeriodTierProgress(
      contract,
      { projected: 0, headline: null, terms: [dormant] },
      new Date("2026-03-01T00:00:00Z"),
      new Date("2026-02-27T00:00:00Z"),
    )!
    expect(progress.daysElapsed).toBe(58)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(false)

    const noFeed = openPeriodTierProgress(
      contract,
      { projected: 0, headline: null, terms: [dormant] },
      new Date("2026-03-01T00:00:00Z"),
      null,
    )!
    expect(noFeed.reachUnjudgeableReason).toBe("data_stale")
  })

  it("starts the reach window at the contract's effective date and ends it at its expiration", () => {
    const progress = openPeriodTierProgress(
      { ...contract, effectiveDate: new Date("2026-03-01T00:00:00Z"), expirationDate: new Date("2026-09-30T00:00:00Z") },
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-29T00:00:00Z"),
      new Date("2026-06-29T00:00:00Z"),
    )!
    expect(progress.periodStart).toBe("2026-03-01T00:00:00.000Z")
    expect(progress.periodEnd).toBe("2026-09-30T23:59:59.999Z")
    expect(progress.daysElapsed).toBe(120)
  })

  it("labels a next tier that pays more as a payable step", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 1_200, headline: 1_200, terms: [state] },
      new Date("2026-06-30T00:00:00Z"),
      new Date("2026-06-30T00:00:00Z"),
    )!
    expect(progress.stepKind).toBe("payable_step")
    expect(progress.noPayableStepReason).toBeNull()
  })

  it("labels a next tier that adds nothing payable, with the carve-out reason when no spend pays", () => {
    const progress = openPeriodTierProgress(
      contract,
      { projected: 0, headline: 0, terms: [{ ...state, payingSpend: 0, share: 0, projected: 0 }] },
      new Date("2026-06-30T00:00:00Z"),
      new Date("2026-06-30T00:00:00Z"),
    )!
    expect(progress).toMatchObject({ nextTierNumber: 2, spendGap: 40_000, additional: 0 })
    expect(progress.stepKind).toBe("no_payable_step")
    expect(progress.noPayableStepReason).toMatch(/carve-out items/)
  })

  it("is null when no ladder term has an open period", () => {
    expect(
      openPeriodTierProgress(contract, { projected: 0, headline: null, terms: [] }, new Date(), new Date()),
    ).toBeNull()
  })
})

describe("tier-progress surfaces read the open-period projection", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/alerts/synthesize-persist.ts",
    "lib/actions/vendor-reports/audit-trail.ts",
    "lib/actions/reports/audit-trail.ts",
  ])("%s", (p) => {
    expect(src(p)).toContain("loadContractOpenPeriodProjection")
    expect(src(p)).toContain("openPeriodTierProgress")
    expect(src(p)).not.toContain("termScopedSpendWhere")
  })

  it.each([
    ["components/vendor/reports/hub/vendor-reports-calculations-tab.tsx", "contract"],
    ["components/facility/reports/reports-calculations-tab.tsx", "accrual"],
  ])("%s renders the shared ledger audit on the %s spend basis", (p, basis) => {
    const tab = src(p)
    expect(tab).not.toContain("computeTierProgressProjection")
    expect(tab).not.toContain("recentSpend / 3")
    expect(tab).toContain(
      `<LedgerCalculationAudit data={data} onClear={onClear} spendBasis="${basis}" />`,
    )
  })

  it("the shared ledger audit projects from the open period, not trailing PO spend", () => {
    const view = src("components/shared/reports/ledger-calculation-audit.tsx")
    expect(view).not.toContain("computeTierProgressProjection")
    expect(view).not.toContain("totalEligibleSpend,")
    expect(view).not.toContain("recentSpend / 3")
    expect(view).toContain("const progress = data.openPeriod")
    expect(view).toContain(
      "<TierProgressProjectionCard progress={progress} spendBasis={spendBasis} />",
    )
    expect(view).toContain("data.ledger.earnedToDate")
  })

  it("the trailing-three-month projection helper is gone", () => {
    expect(existsSync(join(__dirname, "..", "..", "..", "lib/reports/tier-progress-projection.ts"))).toBe(false)
  })

  it("the tier progress card says when the next tier is out of reach this period, and why reach is not judged", () => {
    const card = src("components/shared/reports/tier-progress-projection-card.tsx")
    expect(card).toContain("progress.reachableThisPeriod")
    expect(card).toContain("is not reachable this period at the current rate")
    expect(card).toContain("progress.reachJudgeable")
    expect(card).toContain('progress.reachUnjudgeableReason === "data_stale"')
    expect(card).toContain("Waiting for recent purchase data")
    expect(card).not.toContain("progress.spendGap / progress.monthlySpendRate")
  })

  it("the tier progress card does not pitch a step that adds no payable rebate", () => {
    const card = src("components/shared/reports/tier-progress-projection-card.tsx")
    expect(card).toContain('progress.stepKind === "no_payable_step"')
    expect(card).toContain("No additional rebate projected")
    expect(card).toContain("progress.noPayableStepReason")
    expect(card).toContain('noPayableStep ? "None projected" : formatCurrency(progress.additional)')
  })

  it("the alert synthesis skips a step that adds no payable rebate", () => {
    expect(src("lib/alerts/synthesize-persist.ts")).toContain(
      'nextStepPayable: progress.stepKind === "payable_step"',
    )
    expect(src("lib/alerts/synthesizer.ts")).toContain("if (c.nextStepPayable === false) continue")
  })
})
