import { describe, it, expect } from "vitest"
import {
  buildDiscrepancySampleNotice,
  buildDiscrepancyTotalSubtitle,
} from "@/components/facility/reports/price-discrepancy-table"

const lsc = {
  pricedLoaded: 1500,
  pricedTotal: 42576,
  pricedCap: 1500,
  heldLoaded: 500,
  heldTotal: 1416,
  heldCap: 500,
}

describe("buildDiscrepancySampleNotice", () => {
  it("states both caps and both totals", () => {
    const notice = buildDiscrepancySampleNotice(lsc)
    expect(notice).toContain("1,500 of 42,576 priced discrepancies")
    expect(notice).toContain("500 of 1,416 lines held for review")
    expect(notice).toContain("cover all 43,992")
    expect(notice).toContain("capped at 1,500 priced rows and 500 held rows")
  })

  it("says the priced sample is biased, not just short", () => {
    const notice = buildDiscrepancySampleNotice(lsc)
    expect(notice).toContain("variance % descending")
    expect(notice).toContain("largest overcharges first")
    expect(notice).toContain("biased sample")
  })

  it("names a held-only truncation when every priced row is loaded", () => {
    const notice = buildDiscrepancySampleNotice({
      ...lsc,
      pricedLoaded: 900,
      pricedTotal: 900,
    })
    expect(notice).toContain("Showing all 900 priced discrepancies")
    expect(notice).toContain("500 of 1,416 lines held for review")
    expect(notice).not.toContain("biased sample")
  })

  it("stays silent when the table already shows everything", () => {
    expect(
      buildDiscrepancySampleNotice({
        ...lsc,
        pricedLoaded: 1135,
        pricedTotal: 1135,
        heldLoaded: 20,
        heldTotal: 20,
      }),
    ).toBeNull()
  })

  it("stays silent while a facility-wide total is still unknown", () => {
    expect(buildDiscrepancySampleNotice({ ...lsc, pricedTotal: undefined })).toBeNull()
    expect(buildDiscrepancySampleNotice({ ...lsc, heldTotal: null })).toBeNull()
  })

  it("still labels the truncation when a cap is unknown", () => {
    const notice = buildDiscrepancySampleNotice({ ...lsc, heldCap: null })
    expect(notice).toContain("1,500 of 42,576")
    expect(notice).toContain("capped.")
  })
})

describe("buildDiscrepancyTotalSubtitle", () => {
  it("names the leftover bucket so the three facility-wide counts reconcile", () => {
    expect(buildDiscrepancyTotalSubtitle(3000)).toBe(
      "facility-wide · 3,000 with no dollar impact",
    )
  })

  it("stays a bare scope label when every row has a dollar impact", () => {
    expect(buildDiscrepancyTotalSubtitle(0)).toBe("facility-wide")
    expect(buildDiscrepancyTotalSubtitle(null)).toBe("facility-wide")
    expect(buildDiscrepancyTotalSubtitle(undefined)).toBe("facility-wide")
  })
})
