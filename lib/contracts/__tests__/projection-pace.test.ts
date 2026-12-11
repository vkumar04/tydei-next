import { describe, expect, it } from "vitest"
import { projectionPaceMiss, projectionPaceNote } from "@/lib/contracts/projection-pace"

function ladder(id: string) {
  return {
    id,
    termName: id,
    termType: "spend_rebate",
    appliesTo: "all_products",
    categories: [],
    rebateMethod: "cumulative",
    evaluationPeriod: "annual",
    effectiveStart: new Date("2026-06-01T00:00:00Z"),
    effectiveEnd: new Date("2028-05-31T00:00:00Z"),
    tiers: [
      { tierNumber: 1, spendMin: 1_000_000, spendMax: null, rebateType: "percent_of_spend", rebateValue: 0.1 },
      { tierNumber: 2, spendMin: 1_500_000, spendMax: null, rebateType: "percent_of_spend", rebateValue: 0.15 },
    ],
  }
}

function contract(...ids: string[]) {
  return {
    status: "active",
    effectiveDate: new Date("2026-06-01T00:00:00Z"),
    expirationDate: new Date("2028-05-31T00:00:00Z"),
    terms: ids.map(ladder),
  } as unknown as Parameters<typeof projectionPaceMiss>[0]
}

function projection(tierSpend: number, tierAchieved = 0, share = 1) {
  return {
    projected: 0,
    headline: null,
    terms: [
      {
        termId: "t-1",
        periodStart: "2026-06-01T00:00:00.000Z",
        periodEnd: "2027-05-31T23:59:59.999Z",
        qualifyingSpend: tierSpend,
        payingSpend: tierSpend * share,
        tierSpend,
        share,
        tierAchieved,
        rebatePercent: 0,
        projected: 0,
        latestSpendDate: null,
      },
    ],
  }
}

const ASOF = new Date("2026-12-11T00:00:00Z")

describe("projectionPaceMiss", () => {
  it("names the projected period spend and the threshold when the period is on pace to pay nothing", () => {
    const miss = projectionPaceMiss(contract("t-1"), projection(511_621.23), ASOF, ASOF)!
    expect(miss.threshold).toBe(1_000_000)
    expect(miss.projectedPeriodSpend).toBeCloseTo((511_621.23 * 365) / 193, 0)
    expect(projectionPaceNote(miss)).toBe(
      "On pace for $967,573 by May 31, 2027, below the $1,000,000 needed for a rebate.",
    )
  })

  it.each([
    ["the pace reaches the first tier", projection(600_000), ASOF, ASOF],
    ["a tier is already reached", projection(1_200_000, 1), ASOF, ASOF],
    ["no later tier pays", projection(511_621.23, 0, 0), ASOF, ASOF],
    ["it is too early in the period", projection(10), new Date("2026-06-10T00:00:00Z"), new Date("2026-06-10T00:00:00Z")],
    ["the purchase feed is stale", projection(511_621.23), ASOF, new Date("2026-11-01T00:00:00Z")],
    ["there is no purchase feed", projection(511_621.23), ASOF, null],
  ])("is silent when %s", (_label, state, asOf, feed) => {
    expect(projectionPaceMiss(contract("t-1"), state, asOf, feed)).toBeNull()
  })

  const withTerm = (change: object) => {
    const c = contract("t-1")
    return { ...c, terms: [{ ...c.terms[0], ...change }] } as typeof c
  }

  it.each([
    ["the tiers are paid on growth over a baseline", withTerm({ growthOnly: true, spendBaseline: 2_000_000 })],
    ["the contract ends before the period does", { ...contract("t-1"), expirationDate: new Date("2027-02-28T00:00:00Z") }],
    ["the term ends before the period does", withTerm({ effectiveEnd: new Date("2027-02-28T00:00:00Z") })],
    ["the contract was expired by hand", { ...contract("t-1"), status: "expired" }],
    ["the contract is a draft", { ...contract("t-1"), status: "draft" }],
    [
      "the first dollar already earns a rebate",
      withTerm({
        tiers: [
          { tierNumber: 1, spendMin: 0, spendMax: null, rebateType: "percent_of_spend", rebateValue: 0.02 },
          { tierNumber: 2, spendMin: 500_000, spendMax: null, rebateType: "percent_of_spend", rebateValue: 0.04 },
        ],
      }),
    ],
  ])("is silent when %s", (_label, c) => {
    expect(projectionPaceMiss(c as ReturnType<typeof contract>, projection(0), ASOF, ASOF)).toBeNull()
  })

  it("never rounds the pace up to the threshold it misses", () => {
    expect(projectionPaceNote({ periodEnd: "2027-05-31T23:59:59.999Z", projectedPeriodSpend: 999_999.6, threshold: 1_000_000 })).toContain(
      "On pace for $999,999 ",
    )
  })

  it("is silent when the open period belongs to a different term than the header projects", () => {
    expect(projectionPaceMiss(contract("t-0", "t-1"), projection(511_621.23), ASOF, ASOF)).toBeNull()
  })
})
