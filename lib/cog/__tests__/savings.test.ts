import { describe, it, expect } from "vitest"
import { computeCogSavings, isLikelyUomMismatch, toSavingsSuppressedReason } from "../savings"

describe("computeCogSavings", () => {
  it("is (contractPrice - unitCost) x quantity, positive when the facility paid less", () => {
    expect(computeCogSavings({ contractPrice: 100, unitCost: 90, quantity: 3 })).toEqual({
      savingsAmount: 30,
      uomMismatch: false,
      suppressedReason: null,
    })
    expect(computeCogSavings({ contractPrice: 100, unitCost: 115, quantity: 10 })).toEqual({
      savingsAmount: -150,
      uomMismatch: false,
      suppressedReason: null,
    })
  })

  it("returns null without a positive contract price", () => {
    expect(computeCogSavings({ contractPrice: null, unitCost: 10, quantity: 1 }).savingsAmount).toBeNull()
    expect(computeCogSavings({ contractPrice: 0, unitCost: 10, quantity: 1 }).savingsAmount).toBeNull()
  })

  it("gives no suppression reason when there is nothing to compare", () => {
    expect(computeCogSavings({ contractPrice: null, unitCost: 10, quantity: 1 }).suppressedReason).toBeNull()
    expect(computeCogSavings({ contractPrice: 50, unitCost: 0, quantity: 1 }).suppressedReason).toBeNull()
    expect(computeCogSavings({ contractPrice: 50, unitCost: 40, quantity: 0 }).suppressedReason).toBeNull()
  })

  it("normalizes a stored reason and rejects anything else", () => {
    expect(toSavingsSuppressedReason("exceeds_spend")).toBe("exceeds_spend")
    expect(toSavingsSuppressedReason("uom_mismatch")).toBe("uom_mismatch")
    expect(toSavingsSuppressedReason("other")).toBeNull()
    expect(toSavingsSuppressedReason(null)).toBeNull()
  })

  it("flags a box-vs-each price as a unit-of-measure mismatch in either direction", () => {
    expect(computeCogSavings({ contractPrice: 500, unitCost: 50, quantity: 4 })).toEqual({
      savingsAmount: null,
      uomMismatch: true,
      suppressedReason: "uom_mismatch",
    })
    expect(computeCogSavings({ contractPrice: 20, unitCost: 240.5, quantity: 1 })).toEqual({
      savingsAmount: null,
      uomMismatch: true,
      suppressedReason: "uom_mismatch",
    })
  })

  it("never claims savings larger than the line's own spend", () => {
    expect(computeCogSavings({ contractPrice: 2310, unitCost: 629, quantity: 30 })).toEqual({
      savingsAmount: null,
      uomMismatch: false,
      suppressedReason: "exceeds_spend",
    })
    expect(computeCogSavings({ contractPrice: 7033.5, unitCost: 2000, quantity: 1 })).toEqual({
      savingsAmount: null,
      uomMismatch: false,
      suppressedReason: "exceeds_spend",
    })
  })

  it("keeps a real discount up to the line's own spend", () => {
    expect(computeCogSavings({ contractPrice: 393.56, unitCost: 342, quantity: 2 })).toEqual({
      savingsAmount: 103.12,
      uomMismatch: false,
      suppressedReason: null,
    })
    expect(computeCogSavings({ contractPrice: 190, unitCost: 100, quantity: 1 })).toEqual({
      savingsAmount: 90,
      uomMismatch: false,
      suppressedReason: null,
    })
  })

  it("keeps a non-integer overcharge, which can never exceed the line's spend", () => {
    expect(computeCogSavings({ contractPrice: 100, unitCost: 350, quantity: 2 })).toEqual({
      savingsAmount: -500,
      uomMismatch: false,
      suppressedReason: null,
    })
  })
})

describe("isLikelyUomMismatch", () => {
  it("ignores ordinary variances near 1x", () => {
    expect(isLikelyUomMismatch(100, 110)).toBe(false)
    expect(isLikelyUomMismatch(100, 160)).toBe(false)
  })

  it("accepts small drift around a whole multiple", () => {
    expect(isLikelyUomMismatch(1443.75, 275)).toBe(true)
    expect(isLikelyUomMismatch(612, 100)).toBe(true)
    expect(isLikelyUomMismatch(650, 100)).toBe(false)
  })
})
