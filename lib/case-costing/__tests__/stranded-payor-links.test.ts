import { describe, it, expect } from "vitest"
import {
  payorTermOrStatusChanged,
  strandedPayorLinks,
} from "@/lib/case-costing/stranded-payor-links"

const TERM = {
  status: "active",
  effectiveDate: new Date("2025-01-01"),
  expirationDate: new Date("2025-12-31"),
}
const dates = ["2024-12-31", "2025-01-01", "2025-06-15", "2025-12-31", "2026-01-01"].map(
  (d) => new Date(d),
)

describe("strandedPayorLinks", () => {
  it("counts linked surgery dates outside the term, the first and last day being inside", () => {
    expect(strandedPayorLinks(TERM, dates)).toEqual({ outOfTerm: 2, ineligible: 0 })
  })

  it("is null when every linked case is still in term, or none is linked", () => {
    expect(strandedPayorLinks(TERM, dates.slice(1, 4))).toBeNull()
    expect(strandedPayorLinks({ ...TERM, status: "draft" }, [])).toBeNull()
  })

  it("an expired contract still prices its in-term cases", () => {
    expect(strandedPayorLinks({ ...TERM, status: "expired" }, dates.slice(1, 4))).toBeNull()
  })

  it.each(["pending", "draft", "terminated"])(
    "status %s ignores every link, in term or not",
    (status) => {
      expect(strandedPayorLinks({ ...TERM, status }, dates)).toEqual({
        outOfTerm: 0,
        ineligible: 5,
      })
    },
  )
})

describe("payorTermOrStatusChanged", () => {
  it("compares the term by calendar day and the status by value", () => {
    expect(payorTermOrStatusChanged(TERM, { ...TERM })).toBe(false)
    expect(
      payorTermOrStatusChanged(TERM, {
        ...TERM,
        effectiveDate: new Date("2025-01-01T00:00:00.000Z"),
        expirationDate: "2025-12-31",
      }),
    ).toBe(false)
    expect(payorTermOrStatusChanged(TERM, { ...TERM, status: "expired" })).toBe(true)
    expect(
      payorTermOrStatusChanged(TERM, { ...TERM, expirationDate: new Date("2025-11-30") }),
    ).toBe(true)
    expect(
      payorTermOrStatusChanged(TERM, { ...TERM, effectiveDate: new Date("2025-02-01") }),
    ).toBe(true)
  })
})
