import { describe, expect, it } from "vitest"
import { pricingRowListSavings } from "@/components/facility/cog/pricing-row-savings"

describe("pricingRowListSavings", () => {
  it("returns null when the pricing row has no list price", () => {
    expect(pricingRowListSavings({ listPrice: null, contractPrice: "4500" })).toBeNull()
  })

  it("returns null when the pricing row has no contract price", () => {
    expect(pricingRowListSavings({ listPrice: "5200", contractPrice: null })).toBeNull()
  })

  it("is list minus contract per unit with its share of list", () => {
    const result = pricingRowListSavings({ listPrice: "5200", contractPrice: "4500.1" })
    expect(result?.amount).toBe(699.9)
    expect(result?.pct).toBeCloseTo(13.4596, 4)
  })

  it("keeps the sign when the contract price is above list", () => {
    const result = pricingRowListSavings({ listPrice: "100", contractPrice: "120" })
    expect(result?.amount).toBe(-20)
    expect(result?.pct).toBe(-20)
  })
})
