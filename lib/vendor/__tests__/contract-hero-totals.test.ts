import { describe, it, expect } from "vitest"
import { vendorContractHeroTotals } from "@/lib/vendor/contract-hero-totals"

const portfolio = {
  contractCount: 3,
  totalValue: 2_579_507.8,
  facilities: [{ id: "f-1" }],
}

describe("vendorContractHeroTotals", () => {
  it("adds every in-flight submission to the count, value and facilities", () => {
    const totals = vendorContractHeroTotals(portfolio, [
      { pendingStatus: "draft", totalValue: 100, facility: { id: "f-2" } },
      { pendingStatus: "submitted", totalValue: "250.5", facility: { id: "f-1" } },
      { pendingStatus: "revision_requested", totalValue: 50, facility: { id: "f-3" } },
    ])
    expect(totals.totalContracts).toBe(6)
    expect(totals.totalValue).toBeCloseTo(2_579_908.3, 2)
    expect(totals.facilitiesServed).toBe(3)
  })

  it("counts submitted and revision-requested as pending review, never drafts", () => {
    const totals = vendorContractHeroTotals(portfolio, [
      { pendingStatus: "draft", totalValue: 100 },
      { pendingStatus: "submitted", totalValue: 100 },
      { pendingStatus: "revision_requested", totalValue: 100 },
    ])
    expect(totals.pendingReview).toBe(2)
  })

  it("leaves rejected and withdrawn submissions out", () => {
    const totals = vendorContractHeroTotals(portfolio, [
      { pendingStatus: "rejected", totalValue: 900, facility: { id: "f-9" } },
      { pendingStatus: "withdrawn", totalValue: 900, facility: { id: "f-9" } },
    ])
    expect(totals).toEqual({
      totalContracts: 3,
      totalValue: 2_579_507.8,
      facilitiesServed: 1,
      pendingReview: 0,
    })
  })

  it("reads zero before the portfolio has loaded", () => {
    expect(vendorContractHeroTotals(undefined, [])).toEqual({
      totalContracts: 0,
      totalValue: 0,
      facilitiesServed: 0,
      pendingReview: 0,
    })
  })
})
