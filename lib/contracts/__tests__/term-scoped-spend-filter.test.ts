import { describe, it, expect } from "vitest"
import {
  termScopedSpendWhere,
  termSpendWindow,
} from "@/lib/contracts/term-scoped-spend-filter"

const asOf = new Date("2026-12-01T00:00:00Z")
const contract = {
  effectiveDate: new Date("2022-01-01T00:00:00Z"),
  expirationDate: new Date("2027-12-31T00:00:00Z"),
}

describe("termSpendWindow", () => {
  it("uses the trailing 12 months for a periodic term", () => {
    const w = termSpendWindow({ evaluationPeriod: "annual" }, contract, asOf)
    expect(w.start.toISOString()).toBe("2025-12-01T00:00:00.000Z")
    expect(w.end.toISOString()).toBe(asOf.toISOString())
  })

  it("uses the whole contract to date for a lifetime term", () => {
    const w = termSpendWindow({ evaluationPeriod: "lifetime" }, contract, asOf)
    expect(w.start).toEqual(contract.effectiveDate)
    expect(w.end).toEqual(asOf)
  })

  it("clamps to the contract and term windows like the accrual engine", () => {
    const young = { ...contract, effectiveDate: new Date("2026-06-01T00:00:00Z") }
    expect(termSpendWindow({}, young, asOf).start).toEqual(young.effectiveDate)

    const expired = { ...contract, expirationDate: new Date("2026-03-31T00:00:00Z") }
    expect(termSpendWindow({}, expired, asOf).end).toEqual(expired.expirationDate)

    const termEnd = new Date("2026-09-30T00:00:00Z")
    const termStart = new Date("2026-02-01T00:00:00Z")
    const w = termSpendWindow(
      { effectiveStart: termStart, effectiveEnd: termEnd },
      contract,
      asOf,
    )
    expect(w.start).toEqual(termStart)
    expect(w.end).toEqual(termEnd)
  })
})

describe("termScopedSpendWhere", () => {
  it("counts every vendor-set row in an all-products term, regardless of match status", () => {
    const where = termScopedSpendWhere({
      facilityId: "fac-1",
      vendorIds: ["v-1", "v-2"],
      term: { appliesTo: "all_products", categories: [] },
      contract,
      asOf,
    })
    expect(where).toEqual({
      facilityId: "fac-1",
      vendorId: { in: ["v-1", "v-2"] },
      transactionDate: {
        gte: new Date("2025-12-01T00:00:00Z"),
        lte: asOf,
      },
    })
    expect(where).not.toHaveProperty("matchStatus")
    expect(where).not.toHaveProperty("contractId")
  })

  it("narrows a specific-category term to its categories and their drifted variants", () => {
    const where = termScopedSpendWhere({
      facilityId: "fac-1",
      vendorIds: ["v-1"],
      term: { appliesTo: "specific_category", categories: ["Joint Replacement"] },
      contract,
      cogCategoryUniverse: ["Joint Replacement", "joint replacement", "Spine"],
      asOf,
    })
    expect(where.category).toEqual({
      in: ["Joint Replacement", "joint replacement"],
    })
  })
})
