import { describe, it, expect } from "vitest"
import { updateTermSchema } from "@/lib/validators/contract-terms"

const ALL_TERM_TYPES = [
  "spend_rebate",
  "volume_rebate",
  "price_reduction",
  "market_share",
  "market_share_price_reduction",
  "capitated_price_reduction",
  "capitated_pricing_rebate",
  "po_rebate",
  "carve_out",
  "payment_rebate",
  "compliance_rebate",
  "fixed_fee",
  "locked_pricing",
  "rebate_per_use",
] as const

describe("W1.W-D4 — term type persists through the update payload", () => {
  it("updateTermSchema round-trips every TermType enum value", () => {
    for (const tt of ALL_TERM_TYPES) {
      const parsed = updateTermSchema.parse({ termType: tt })
      expect(parsed.termType, `termType=${tt} must survive validation`).toBe(tt)
    }
  })

  it("stripping tiers / scope / capital fields from the update payload still leaves termType", () => {
    const parsed = updateTermSchema.parse({
      termName: "Whatever",
      termType: "volume_rebate",
      capitalCost: 100_000,
      interestRate: 0.04,
      termMonths: 60,
      tiers: [],
      scopedItemNumbers: ["A", "B"],
      scopedCategoryIds: ["cat-1"],
    })

    const {
      tiers: _tiers,
      scopedItemNumbers: _scopedItemNumbers,
      scopedCategoryId: _scopedCategoryId,
      scopedCategoryIds: _scopedCategoryIds,
      customAmortizationRows: _customAmortizationRows,
      capitalCost: _capitalCost,
      interestRate: _interestRate,
      termMonths: _termMonths,
      downPayment: _downPayment,
      paymentCadence: _paymentCadence,
      amortizationShape: _amortizationShape,
      ...termData
    } = parsed
    void _tiers
    void _scopedItemNumbers
    void _scopedCategoryId
    void _scopedCategoryIds
    void _customAmortizationRows
    void _capitalCost
    void _interestRate
    void _termMonths
    void _downPayment
    void _paymentCadence
    void _amortizationShape

    expect(termData.termType).toBe("volume_rebate")
    expect(termData.termName).toBe("Whatever")
  })

  it("switching between spend_rebate and volume_rebate does not collapse to a default", () => {
    const a = updateTermSchema.parse({ termType: "volume_rebate" })
    expect(a.termType).toBe("volume_rebate")

    const b = updateTermSchema.parse({ termType: "spend_rebate" })
    expect(b.termType).toBe("spend_rebate")
  })
})
