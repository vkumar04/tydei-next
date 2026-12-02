import { describe, expect, it } from "vitest"
import { pricingRowsToItems } from "../pricing-file-reader"

function rowsFor(
  headers: string[],
  data: string[][],
): Record<string, string>[] {
  return data.map((vals) => {
    const row: Record<string, string> = {}
    headers.forEach((h, i) => {
      row[h] = vals[i] ?? ""
    })
    return row
  })
}

describe("pricingRowsToItems — SKU header aliases", () => {
  it("matches the Arthrex 'ReferenceNumber' header (real-world regression)", () => {
    const headers = ["ReferenceNumber", "Description", "Product Catgory", "UOM", "Price"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [
        ["6-820-00", "NTI Gas Warmer", "Joints-Ortho", "EA", "3360.00"],
        ["AR-9835", "Apollo RF H50", "Joints-Ortho", "EA", "260.00"],
      ]),
    )
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      itemNumber: "6-820-00",
      description: "NTI Gas Warmer",
      proposedPrice: 3360,
    })
  })

  it.each([
    ["Catalog Item"],
    ["PROD CD"],
    ["Reference numer"],
    ["Part Number"],
    ["Item No"],
  ])("matches the canonical-list alias %s", (skuHeader) => {
    const headers = [skuHeader, "Description", "Price"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["SKU-1", "Widget", "10.00"]]),
    )
    expect(items).toHaveLength(1)
    expect(items[0]!.itemNumber).toBe("SKU-1")
  })

  it("still returns [] when no SKU-like column exists", () => {
    const headers = ["Foo", "Bar"]
    expect(pricingRowsToItems(headers, rowsFor(headers, [["a", "b"]]))).toEqual([])
  })
})

describe("pricingRowsToItems — proposed vs current price", () => {
  it("keeps Proposed Price and Current Price on separate columns", () => {
    const headers = ["Item No", "Proposed Price", "Current Price", "Qty"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["SKU-1", "9.00", "10.00", "120"]]),
    )
    expect(items[0]).toMatchObject({
      itemNumber: "SKU-1",
      proposedPrice: 9,
      currentPrice: 10,
      estimatedAnnualQty: 120,
    })
  })

  it("does not let a generic 'Price' column double as both proposed and current", () => {
    const headers = ["Item No", "Price", "Cost"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["SKU-1", "9.00", "10.00"]]),
    )
    expect(items[0]).toMatchObject({ proposedPrice: 9, currentPrice: 10 })
  })

  it("treats a lone 'Cost' column as current price, not proposed", () => {
    const headers = ["Item No", "Cost"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["SKU-1", "10.00"]]),
    )
    expect(items[0]!.currentPrice).toBe(10)
    expect(items[0]!.proposedPrice).toBe(0)
  })
})

describe("pricingRowsToItems — mappingOverride (uploader improvements 1, 2026-06-13)", () => {
  it("override wins over auto-detect for every field", () => {
    const headers = ["SKU", "Mfr Code", "Quote", "Today"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["WRONG-1", "RIGHT-1", "$12.50", "15.00"]]),
      {
        itemNumber: "Mfr Code",
        description: null,
        currentPrice: "Today",
        proposedPrice: "Quote",
        quantity: null,
      },
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      itemNumber: "RIGHT-1",
      proposedPrice: 12.5,
      currentPrice: 15,
      estimatedAnnualQty: null,
    })
  })

  it("an explicit null in the override unmaps a field even when an alias matches", () => {
    const headers = ["SKU", "Price"]
    const items = pricingRowsToItems(
      headers,
      rowsFor(headers, [["A-1", "9.00"]]),
      {
        itemNumber: "SKU",
        description: null,
        currentPrice: null,
        proposedPrice: null,
        quantity: null,
      },
    )
    expect(items[0]).toMatchObject({ itemNumber: "A-1", proposedPrice: 0, currentPrice: null })
  })
})
