import { describe, expect, it } from "vitest"
import {
  calculateComplianceRate,
  complianceFromMatchStatus,
  complianceRatePercent,
  evaluatePurchaseCompliance,
  type ComplianceContract,
} from "@/lib/contracts/compliance"
import { parseComplianceWindow } from "@/lib/contracts/compliance-window"

const contract: ComplianceContract = {
  id: "c-1",
  vendorId: "v-1",
  effectiveDate: new Date("2026-01-01"),
  expirationDate: new Date("2026-12-31"),
  approvedItems: new Set(["ABC-100"]),
  priceByItem: new Map([["ABC-100", 100]]),
}

describe("complianceFromMatchStatus", () => {
  const base = {
    variancePercent: null,
    uomMismatch: false,
    vendorHasContract: true,
    skuOnContract: true,
  }

  it("on_contract is compliant", () => {
    expect(complianceFromMatchStatus({ ...base, matchStatus: "on_contract" })).toEqual({
      compliant: true,
      reasons: [],
    })
  })

  it("an off-contract item from a contracted vendor is an unapproved item, not compliant", () => {
    expect(
      complianceFromMatchStatus({ ...base, matchStatus: "off_contract_item" }),
    ).toEqual({ compliant: false, reasons: ["unapproved_item"] })
  })

  it("an off-contract item from a vendor without a contract is off contract", () => {
    expect(
      complianceFromMatchStatus({
        ...base,
        matchStatus: "off_contract_item",
        vendorHasContract: false,
      }),
    ).toEqual({ compliant: false, reasons: ["off_contract"] })
  })

  it("unknown vendor is off contract", () => {
    expect(complianceFromMatchStatus({ ...base, matchStatus: "unknown_vendor" })?.reasons).toEqual([
      "off_contract",
    ])
  })

  it("out-of-scope rows defer to the pure evaluator instead of the matcher's category and facility gates", () => {
    expect(complianceFromMatchStatus({ ...base, matchStatus: "out_of_scope" })).toBeNull()
  })

  it("rows the matcher's fallbacks matched without a contract price for the SKU defer to the pure evaluator", () => {
    expect(
      complianceFromMatchStatus({ ...base, matchStatus: "on_contract", skuOnContract: false }),
    ).toBeNull()
    expect(
      complianceFromMatchStatus({
        ...base,
        matchStatus: "price_variance",
        variancePercent: 3,
        skuOnContract: false,
      }),
    ).toBeNull()
  })

  it("a discount is never a violation, however large", () => {
    expect(
      complianceFromMatchStatus({
        ...base,
        matchStatus: "price_variance",
        variancePercent: -40,
      }),
    ).toEqual({ compliant: true, reasons: [] })
  })

  it("an overcharge above 5% is a violation, at or below 5% is not", () => {
    expect(
      complianceFromMatchStatus({ ...base, matchStatus: "price_variance", variancePercent: 7 })
        ?.compliant,
    ).toBe(false)
    expect(
      complianceFromMatchStatus({ ...base, matchStatus: "price_variance", variancePercent: 4 })
        ?.compliant,
    ).toBe(true)
  })

  it("a unit-of-measure mismatch needs review and is not compliant", () => {
    expect(
      complianceFromMatchStatus({
        ...base,
        matchStatus: "price_variance",
        variancePercent: 900,
        uomMismatch: true,
      }),
    ).toEqual({ compliant: false, reasons: ["uom_review"] })
  })

  it("keeps discounts and overcharges of 5% or less compliant", () => {
    for (const variancePercent of [-30, 0, 5]) {
      expect(
        complianceFromMatchStatus({ ...base, matchStatus: "price_variance", variancePercent })
          ?.compliant,
      ).toBe(true)
    }
  })

  it("pending rows defer to the pure evaluator", () => {
    expect(complianceFromMatchStatus({ ...base, matchStatus: "pending" })).toBeNull()
  })
})

describe("evaluatePurchaseCompliance SKU matching", () => {
  it("matches SKUs through normalizeSku (case and whitespace)", () => {
    const result = evaluatePurchaseCompliance(
      {
        vendorId: "v-1",
        vendorItemNo: " abc-100 ",
        unitPrice: 100,
        purchaseDate: new Date("2026-06-01"),
      },
      [contract],
    )
    expect(result).toEqual({ compliant: true, reasons: [] })
  })

  it("a discounted purchase is compliant", () => {
    const result = evaluatePurchaseCompliance(
      {
        vendorId: "v-1",
        vendorItemNo: "ABC-100",
        unitPrice: 50,
        purchaseDate: new Date("2026-06-01"),
      },
      [contract],
    )
    expect(result.compliant).toBe(true)
  })

  it("an unlisted item is not compliant", () => {
    const rate = calculateComplianceRate(
      [
        {
          vendorId: "v-1",
          vendorItemNo: "ZZZ-9",
          unitPrice: 10,
          purchaseDate: new Date("2026-06-01"),
        },
      ],
      [contract],
    )
    expect(rate.compliantPurchases).toBe(0)
    expect(rate.violationCounts.unapproved_item).toBe(1)
  })
})

describe("complianceRatePercent", () => {
  it("is null with no purchases and rounds to one decimal", () => {
    expect(complianceRatePercent(0, 0)).toBeNull()
    expect(complianceRatePercent(1, 3)).toBe(33.3)
  })
})

describe("parseComplianceWindow", () => {
  it("rejects an inverted range", () => {
    expect(parseComplianceWindow("2026-12-01", "2026-01-01")).toEqual({
      ok: false,
      error: "The start date must be on or before the end date.",
    })
  })

  it("rejects an unparseable date", () => {
    expect(parseComplianceWindow("nope", "2026-01-01").ok).toBe(false)
  })

  it("includes the whole end day", () => {
    const w = parseComplianceWindow("2026-01-01", "2026-01-31")
    if (!w.ok) throw new Error(w.error)
    expect(w.from.toISOString()).toBe("2026-01-01T00:00:00.000Z")
    expect(w.to.toISOString()).toBe("2026-01-31T23:59:59.999Z")
  })
})
