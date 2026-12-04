import { describe, expect, it } from "vitest"
import { priceDiscrepancyCsv } from "@/components/facility/reports/price-discrepancy-csv"
import type { PriceDiscrepancy } from "@/components/facility/reports/price-discrepancy-table"

function row(overrides: Partial<PriceDiscrepancy>): PriceDiscrepancy {
  return {
    id: "r",
    invoiceId: "i",
    invoiceNumber: "PO-1",
    vendorName: "Arthrex",
    vendorId: "v",
    itemDescription: "Screw",
    vendorItemNo: "SKU-1",
    invoicePrice: 120,
    contractPrice: 100,
    variancePercent: 20,
    quantity: 2,
    totalLineCost: 240,
    varianceBand: "significant_overcharge",
    uomMismatch: false,
    priceDiscrepancyReason: null,
    ...overrides,
  }
}

function parse(csv: string) {
  const split = (line: string) => line.split(",").map((c) => c.replace(/^"|"$/g, ""))
  const [header, ...lines] = csv.split("\n")
  const columns = split(header)
  return lines.map((line) => {
    const cells = split(line)
    return Object.fromEntries(columns.map((c, i) => [c, cells[i]]))
  })
}

describe("priceDiscrepancyCsv", () => {
  it("exports the held-for-review reason for exceeds-spend and unit-mismatch rows", () => {
    const [priced, exceeds, uom] = parse(
      priceDiscrepancyCsv([
        row({ id: "p" }),
        row({
          id: "e",
          variancePercent: null,
          varianceBand: null,
          priceDiscrepancyReason: "exceeds_spend",
        }),
        row({
          id: "u",
          variancePercent: null,
          varianceBand: null,
          uomMismatch: true,
          priceDiscrepancyReason: "uom_mismatch",
        }),
      ]),
    )
    expect(priced["Held for Review"]).toBe("")
    expect(exceeds["Held for Review"]).toBe("Exceeds spend")
    expect(exceeds["Variance %"]).toBe("")
    expect(exceeds["Unit of Measure Mismatch"]).toBe("No")
    expect(uom["Held for Review"]).toBe("Unit mismatch")
    expect(uom["Unit of Measure Mismatch"]).toBe("Yes")
  })

  it("exports the per-line variance dollars and the 2% / 5% severity label, and none for a held row", () => {
    const [priced, review, held] = parse(
      priceDiscrepancyCsv([
        row({ id: "p" }),
        row({ id: "r", invoicePrice: 104, variancePercent: 4, quantity: 10, varianceBand: "minor_overcharge" }),
        row({
          id: "u",
          variancePercent: null,
          varianceBand: null,
          uomMismatch: true,
          priceDiscrepancyReason: "uom_mismatch",
        }),
      ]),
    )
    expect(priced["Variance $ (line)"]).toBe("40.00")
    expect(priced.Severity).toBe("Violation (over 5%)")
    expect(review["Variance $ (line)"]).toBe("40.00")
    expect(review.Severity).toBe("Review (over 2–5%)")
    expect(held["Variance $ (line)"]).toBe("")
    expect(held.Severity).toBe("")
  })

  it("leaves the line variance blank for a zero or negative quantity, as computeCogSavings does", () => {
    const [zero, negative] = parse(
      priceDiscrepancyCsv([row({ id: "z", quantity: 0 }), row({ id: "n", quantity: -3 })]),
    )
    expect(zero["Variance $ (line)"]).toBe("")
    expect(negative["Variance $ (line)"]).toBe("")
  })
})
