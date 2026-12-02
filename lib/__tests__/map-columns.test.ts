import { describe, it, expect } from "vitest"

import { localMapColumns } from "@/lib/map-columns"

const WIZARD_TARGET_FIELDS = [
  { key: "inventoryNumber", label: "Inventory Number", required: true },
  { key: "inventoryDescription", label: "Description", required: true },
  { key: "vendorName", label: "Vendor Name", required: false },
  { key: "vendorItemNo", label: "Vendor Item No", required: false },
  { key: "manufacturerNo", label: "Manufacturer No", required: false },
  { key: "unitCost", label: "Unit Cost", required: true },
  { key: "extendedPrice", label: "Extended Price", required: false },
  { key: "quantity", label: "Quantity", required: false },
  { key: "transactionDate", label: "Transaction Date", required: true },
  { key: "category", label: "Category", required: false },
] as const

const CHARLES_SHORT_HEADERS = [
  "Purchase Order Number",
  "Vendor",
  "Vendor Item Number",
  "Inventory Description",
  "Date Ordered",
  "Return Date",
  "Quantity Ordered",
  "UOM Ordered",
  "Conversion Factor Ordered",
  "Unit Cost",
  "Extended Cost",
]

describe("localMapColumns — Charles short COG CSV (W2.C-A)", () => {
  it("maps all four REQUIRED wizard fields to source headers", () => {
    const mapping = localMapColumns(CHARLES_SHORT_HEADERS, [
      ...WIZARD_TARGET_FIELDS,
    ])

    expect(mapping.inventoryNumber, "inventoryNumber").toBeTruthy()
    expect(mapping.inventoryDescription, "inventoryDescription").toBeTruthy()
    expect(mapping.unitCost, "unitCost").toBeTruthy()
    expect(mapping.transactionDate, "transactionDate").toBeTruthy()
  })

  it("maps inventoryNumber to 'Vendor Item Number' when that's the only item-identifier column", () => {
    const mapping = localMapColumns(CHARLES_SHORT_HEADERS, [
      ...WIZARD_TARGET_FIELDS,
    ])
    expect(mapping.inventoryNumber).toBe("Vendor Item Number")
  })

  it("maps transactionDate to 'Date Ordered'", () => {
    const mapping = localMapColumns(CHARLES_SHORT_HEADERS, [
      ...WIZARD_TARGET_FIELDS,
    ])
    expect(mapping.transactionDate).toBe("Date Ordered")
  })

  it("maps unitCost to 'Unit Cost' and inventoryDescription to 'Inventory Description'", () => {
    const mapping = localMapColumns(CHARLES_SHORT_HEADERS, [
      ...WIZARD_TARGET_FIELDS,
    ])
    expect(mapping.unitCost).toBe("Unit Cost")
    expect(mapping.inventoryDescription).toBe("Inventory Description")
  })
})

describe("localMapColumns — category column header variants/typos", () => {
  const TARGET = [{ key: "category", label: "Category", required: false }] as const

  it("detects the 'Product Catgory' typo as the category column", () => {
    const headers = ["ReferenceNumber", "Description", "Product Catgory", "UOM", "Price"]
    const mapping = localMapColumns(headers, [...TARGET])
    expect(mapping.category).toBe("Product Catgory")
  })

  it.each([
    ["Product Category", "Product Category"],
    ["product_category", "product_category"],
    ["Product Type", "Product Type"],
    ["Classification", "Classification"],
    ["Division", "Division"],
    ["Department", "Department"],
  ])("detects %s as the category column", (header, expected) => {
    const headers = ["ReferenceNumber", "Description", header, "UOM", "Price"]
    const mapping = localMapColumns(headers, [...TARGET])
    expect(mapping.category).toBe(expected)
  })
})

describe("localMapColumns — SKU column header variants (Catalog Item / Reference Number)", () => {
  const TARGET = [{ key: "vendorItemNo", label: "Vendor Item No", required: false }] as const

  it.each([
    ["Catalog Item", "Catalog Item"],
    ["Reference Number", "Reference Number"],
    ["ReferenceNumber", "ReferenceNumber"],
  ])("detects %s as the SKU (vendorItemNo) column", (header, expected) => {
    const headers = [header, "Description", "Product Category", "Price"]
    const mapping = localMapColumns(headers, [...TARGET])
    expect(mapping.vendorItemNo).toBe(expected)
  })
})

describe("vendor name column detection", () => {
  const TARGET = [{ key: "vendorName", label: "Vendor Name", required: false }] as const

  it.each([
    ["Vendor / Supplier Name"],
    ["Supplier/Vendor Name"],
    ["Vendor Name"],
  ])("detects %s as the vendorName column", (header) => {
    const headers = ["Transaction Date", header, "Vendor Item Number", "Unit Price"]
    expect(localMapColumns(headers, [...TARGET]).vendorName).toBe(header)
  })
})
