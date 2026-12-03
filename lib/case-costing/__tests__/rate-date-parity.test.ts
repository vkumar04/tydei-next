import { describe, it, expect } from "vitest"
import {
  buildCptRateSchedule,
  resolveCaseReimbursement,
} from "../cpt-rate-map"
import {
  lookupReimbursement,
  type PayorCptRate,
} from "../reimbursement-lookup"
import { normalizePayorCptRates } from "../payor-rate-normalize"

const CPT = "22552"

const MULTI_YEAR = [
  { cpt: CPT, rate: 1000, effectiveDate: "2023-06-01" },
  { cpt: CPT, rate: 2000, effectiveDate: "2024-06-01" },
  { cpt: CPT, rate: 3000, effectiveDate: "2025-06-01" },
]

function normalizeLikePayorMargin(rows: typeof MULTI_YEAR): PayorCptRate[] {
  return normalizePayorCptRates(rows, "commercial")
}

function viaCanonical(asOf: Date) {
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
      },
    ]),
    asOf,
  )
}

function viaPayorMargin(asOf: Date) {
  return lookupReimbursement(
    { primaryCptCode: CPT, payorType: "commercial", dateOfSurgery: asOf },
    normalizeLikePayorMargin(MULTI_YEAR),
  )
}

describe("payor rate date selection — the two reducers must agree", () => {
  it.each([
    ["a 2023 case", "2023-09-15", 1000],
    ["a 2024 case", "2024-09-15", 2000],
    ["a 2025 case", "2025-09-15", 3000],
  ])("%s resolves to its own contract year", (_label, iso, expected) => {
    const asOf = new Date(iso)
    expect(viaCanonical(asOf)).toBe(expected)
    expect(viaPayorMargin(asOf).reimbursement).toBe(expected)
  })

  it("does not report a guess as an exact match", () => {
    const r = viaPayorMargin(new Date("2024-09-15"))
    expect(r.source).toBe("exact")
    expect(r.reimbursement).toBe(2000)
  })

  it("a boundary date takes the window it opens", () => {
    const asOf = new Date("2024-06-01")
    expect(viaCanonical(asOf)).toBe(2000)
    expect(viaPayorMargin(asOf).reimbursement).toBe(2000)
  })

  it("regression: dropping effectiveFrom collapses to first-row-wins", () => {
    const undated: PayorCptRate[] = MULTI_YEAR.map((r) => ({
      payorType: "commercial",
      cptCode: r.cpt,
      reimbursement: r.rate,
    }))
    const wrong = lookupReimbursement(
      { primaryCptCode: CPT, payorType: "commercial", dateOfSurgery: new Date("2024-09-15") },
      undated,
    )
    expect(wrong.reimbursement).toBe(1000)
    expect(wrong.reimbursement).not.toBe(viaCanonical(new Date("2024-09-15")))
  })
})
