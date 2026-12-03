import { describe, it, expect } from "vitest"
import { buildCptRateSchedule, resolveCaseReimbursement as resolveCase } from "../cpt-rate-map"

const resolveCaseReimbursement = (...args: Parameters<typeof resolveCase>): number =>
  resolveCase(...args).amount

const CPT = "22552"

const MULTI_YEAR = [
  { cpt: CPT, rate: 1000, effectiveDate: "2023-06-01" },
  { cpt: CPT, rate: 2000, effectiveDate: "2024-06-01" },
  { cpt: CPT, rate: 3000, effectiveDate: "2025-06-01" },
]

function viaCanonical(asOf: Date, multiProcedureRule: unknown = {}) {
  return resolveCaseReimbursement(
    {
      storedReimbursement: 0,
      payorClass: "Commercial",
      payorContractId: null,
      primaryCptCode: CPT,
      procedureCptCodes: [],
    },
    buildCptRateSchedule([
      {
        id: "pc-1",
        payorName: "Aetna",
        payorType: "commercial",
        cptRates: MULTI_YEAR,
        multiProcedureRule,
      },
    ]),
    asOf,
  )
}

describe("payor rate date selection", () => {
  it.each([
    ["a 2023 case", "2023-09-15", 1000],
    ["a 2024 case", "2024-09-15", 2000],
    ["a 2025 case", "2025-09-15", 3000],
  ])(
    "%s resolves to its own contract year, with or without a multiple-procedure rule",
    (_label, iso, expected) => {
      const asOf = new Date(iso)
      expect(viaCanonical(asOf)).toBe(expected)
      expect(
        viaCanonical(asOf, { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null }),
      ).toBe(expected)
    },
  )

  it("a boundary date takes the window it opens", () => {
    expect(viaCanonical(new Date("2024-06-01"))).toBe(2000)
  })
})
