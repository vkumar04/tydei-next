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

const overlappingTiers = [
  { tierNumber: 1, spendMin: 0, spendMax: 200000, rebateType: "percent_of_spend", rebateValue: 0.01 },
  { tierNumber: 2, spendMin: 100000, rebateType: "percent_of_spend", rebateValue: 0.02 },
] as TermFormValues["tiers"]

describe("seedTermDates", () => {
  it("fills a blank start date from the contract and keeps set ones", () => {
    const seeded = seedTermDates(
      [term({ effectiveStart: "" }), term()],
      { effectiveDate: "2023-06-07T00:00:00.000Z" },
    )
    expect(seeded[0].effectiveStart).toBe("2023-06-07")
    expect(seeded[1].effectiveStart).toBe("2025-01-01")
  })

  it("leaves a blank end date blank so the term stays evergreen", () => {
    const [seeded] = seedTermDates([term({ effectiveEnd: "" })], {
      effectiveDate: new Date("2023-06-07T00:00:00Z"),
    })
    expect(seeded.effectiveEnd).toBe("")
  })

  it("leaves the start blank when the contract has no date", () => {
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

  it("does not block an existing term on tier ordering, which the update path never checked", () => {
    expect(termsSaveProblem([term({ id: "t1", tiers: overlappingTiers })], "c1")).toBeNull()
  })

  it("still checks tier ordering on a new term", () => {
    expect(termsSaveProblem([term({ tiers: overlappingTiers })], "c1")).toMatch(/^"Spend rebate": /)
  })

  it("never ends with a period and names the field on a default message", () => {
    const problem = termsSaveProblem(
      [term({ tiers: [{ tierNumber: 1, spendMin: -5, rebateType: "percent_of_spend", rebateValue: 0.01 }] as TermFormValues["tiers"] })],
      "c1",
    )
    expect(problem).toMatch(/^"Spend rebate": tier 1 spendMin: /)
    expect(problem?.endsWith(".")).toBe(false)
  })
})
