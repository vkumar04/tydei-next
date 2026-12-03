import { describe, it, expect } from "vitest"
import { vendorSpendSource } from "../spend-source"

describe("vendor prospective spend source label", () => {
  it("labels a deal-estimate figure as the deal estimate, even on a two-way connection with data", () => {
    const s = vendorSpendSource({ twoWay: true, hasData: true, seededFromDeal: true })
    expect(s.kind).toBe("deal_estimate")
    expect(s.sublabel).toMatch(/deal estimate/)
    expect(s.sublabel).not.toMatch(/purchases from you/)
    expect(s.sourceNote).not.toMatch(/purchases from you/)
    expect(s.editable).toBe(true)
  })

  it("locks and labels the facility's purchases only when the figure is the two-way data", () => {
    expect(vendorSpendSource({ twoWay: true, hasData: true, seededFromDeal: false })).toMatchObject({
      kind: "facility_purchases",
      editable: false,
    })
  })

  it("labels one-way data as the vendor's own COG, editable", () => {
    expect(vendorSpendSource({ twoWay: false, hasData: true, seededFromDeal: false })).toMatchObject({
      kind: "vendor_cog",
      editable: true,
    })
  })

  it("never locks a figure when there is no data", () => {
    for (const twoWay of [true, false]) {
      const s = vendorSpendSource({ twoWay, hasData: false, seededFromDeal: false })
      expect(s.kind).toBe("manual")
      expect(s.editable).toBe(true)
    }
  })
})
