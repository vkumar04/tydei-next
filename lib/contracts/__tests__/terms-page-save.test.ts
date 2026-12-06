import { describe, expect, it } from "vitest"
import {
  reseedNewTermDates,
  seedTermDates,
  termsOutsideContractWindow,
  termsOutsideContractWindowWarning,
  termsSaveProblem,
  withContractTermDates,
} from "@/lib/contracts/terms-page-save"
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

describe("withContractTermDates", () => {
  it("prefills a new term's start and end from the contract dates", () => {
    const seeded = withContractTermDates(term({ effectiveStart: "", effectiveEnd: "" }), {
      effectiveDate: "2026-01-01",
      expirationDate: "2028-12-31T00:00:00.000Z",
    })
    expect(seeded.effectiveStart).toBe("2026-01-01")
    expect(seeded.effectiveEnd).toBe("2028-12-31")
  })

  it("leaves the end blank for an evergreen contract and keeps dates already set", () => {
    const seeded = withContractTermDates(term({ effectiveStart: "2027-03-01", effectiveEnd: "" }), {
      effectiveDate: "2026-01-01",
      expirationDate: "9999-12-31T00:00:00.000Z",
    })
    expect(seeded.effectiveStart).toBe("2027-03-01")
    expect(seeded.effectiveEnd).toBe("")
  })

  it("leaves both blank when the contract has no dates yet", () => {
    const seeded = withContractTermDates(term({ effectiveStart: "", effectiveEnd: "" }), undefined)
    expect(seeded.effectiveStart).toBe("")
    expect(seeded.effectiveEnd).toBe("")
  })
})

describe("reseedNewTermDates", () => {
  const before = { effectiveDate: "2026-01-01", expirationDate: "2028-12-31" }
  const after = { effectiveDate: "2026-03-01", expirationDate: "2029-02-28" }

  it("moves an unsaved term that still has the old contract window to the new one", () => {
    const next = reseedNewTermDates(
      [term({ id: undefined, effectiveStart: "2026-01-01", effectiveEnd: "2028-12-31" })],
      before,
      after,
    )
    expect(next?.[0]).toMatchObject({ effectiveStart: "2026-03-01", effectiveEnd: "2029-02-28" })
  })

  it("leaves edited dates and saved terms alone", () => {
    const next = reseedNewTermDates(
      [
        term({ id: undefined, effectiveStart: "2026-06-01", effectiveEnd: "2028-12-31" }),
        term({ id: "t-1", effectiveStart: "2026-01-01", effectiveEnd: "2028-12-31" }),
      ],
      before,
      after,
    )
    expect(next).toBeNull()
  })

  it("does nothing when the contract window did not change", () => {
    expect(
      reseedNewTermDates([term({ id: undefined, effectiveStart: "2026-01-01" })], before, { ...before }),
    ).toBeNull()
  })
})

describe("termsOutsideContractWindow", () => {
  const contract = { effectiveDate: "2026-01-01", expirationDate: "2028-12-31" }

  it("names terms that start before or end after the contract", () => {
    const names = termsOutsideContractWindow(
      [
        term({ termName: "Early", effectiveStart: "2025-06-01", effectiveEnd: "2028-12-31" }),
        term({ termName: "Inside", effectiveStart: "2026-01-01", effectiveEnd: "2028-12-31" }),
        term({ termName: "Late", effectiveStart: "2026-01-01", effectiveEnd: "2029-06-30" }),
      ],
      contract,
    )
    expect(names).toEqual(["Early", "Late"])
    expect(termsOutsideContractWindowWarning(names)).toMatch(/^Early, Late run outside the contract's dates/)
    expect(termsOutsideContractWindowWarning([])).toBeNull()
  })
})
