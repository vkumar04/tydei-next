import { describe, expect, it } from "vitest"
import { seedTermDates, termsSaveProblem } from "@/lib/contracts/terms-page-save"
import type { TermFormValues } from "@/lib/validators/contract-terms"

function term(overrides: Partial<TermFormValues> = {}): TermFormValues {
  return {
    termName: "Spend rebate",
    termType: "spend_rebate",
    baselineType: "spend_based",
    evaluationPeriod: "annual",
    paymentTiming: "quarterly",
    appliesTo: "all_products",
    rebateMethod: "cumulative",
    effectiveStart: "2025-01-01",
    effectiveEnd: "2026-12-31",
    tiers: [],
    ...overrides,
  } as TermFormValues
}

describe("seedTermDates", () => {
  it("fills blank term dates from the contract and keeps set ones", () => {
    const seeded = seedTermDates(
      [term({ effectiveStart: "", effectiveEnd: "" }), term()],
      { effectiveDate: "2023-06-07T00:00:00.000Z", expirationDate: new Date("2027-06-07T00:00:00Z") },
    )
    expect(seeded[0]).toMatchObject({ effectiveStart: "2023-06-07", effectiveEnd: "2027-06-07" })
    expect(seeded[1]).toMatchObject({ effectiveStart: "2025-01-01", effectiveEnd: "2026-12-31" })
  })

  it("leaves dates blank when the contract has none", () => {
    const [seeded] = seedTermDates([term({ effectiveStart: "" })], null)
    expect(seeded.effectiveStart).toBe("")
  })
})

describe("termsSaveProblem", () => {
  it("returns null for valid terms", () => {
    expect(termsSaveProblem([term(), term({ id: "t1" })], "c1")).toBeNull()
  })

  it("names the term and the first problem", () => {
    expect(termsSaveProblem([term(), term({ termName: "Carve", effectiveStart: "" })], "c1")).toBe(
      '"Carve": Start date is required',
    )
  })

  it("falls back to the position when the term has no name", () => {
    expect(termsSaveProblem([term({ termName: "" })], "c1")).toBe("Term 1: Term name is required")
  })
})
