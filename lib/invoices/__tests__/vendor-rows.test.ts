import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  contractFindMany: vi.fn(),
  invoiceFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: h.contractFindMany },
    invoice: { findMany: h.invoiceFindMany },
  },
}))

import { Prisma } from "@/lib/generated/prisma/client"
import {
  gateVendorInvoicePricing,
  vendorInvoicePricingVisible,
  type VendorInvoiceSource,
} from "@/lib/invoices/vendor-rows"

const VENDOR = "ven-a"

function line(over: Partial<VendorInvoiceSource["lineItems"][number]> = {}) {
  return {
    id: "li-1",
    isFlagged: false,
    totalLineCost: new Prisma.Decimal(200),
    invoiceQuantity: 2,
    contractPrice: new Prisma.Decimal(80),
    varianceAmount: new Prisma.Decimal(40),
    poExcessAmount: new Prisma.Decimal(0),
    validationFlags: ["price_variance"],
    pricingContractId: "ctr-own",
    ...over,
  }
}

function invoice(over: Partial<VendorInvoiceSource> = {}): VendorInvoiceSource {
  return {
    id: "inv-1",
    invoiceNumber: "INV-1",
    invoiceDate: new Date("2026-12-01T00:00:00Z"),
    status: "submitted",
    disputeStatus: "none",
    disputeNote: null,
    totalInvoiceCost: new Prisma.Decimal(200),
    createdAt: new Date("2026-12-01T00:00:00Z"),
    validatedAt: new Date("2026-12-01T00:00:00Z"),
    validationFlags: [],
    duplicateOfId: null,
    facility: { id: "fac-1", name: "Facility" },
    purchaseOrder: null,
    lineItems: [line()],
    ...over,
  }
}

function primaryContracts(ids: string[]) {
  h.contractFindMany.mockImplementation(
    async (args: { where: { AND: [{ id: { in: string[] } }, unknown] } }) =>
      args.where.AND[0].id.in.filter((id) => ids.includes(id)).map((id) => ({ id })),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  primaryContracts(["ctr-own"])
  h.invoiceFindMany.mockResolvedValue([])
})

describe("gateVendorInvoicePricing", () => {
  it("returns contract-derived numbers when every line is priced on a contract the vendor is primary on and can see", async () => {
    const [row] = await gateVendorInvoicePricing([invoice()], VENDOR, undefined)
    expect(row).toMatchObject({
      pricingVisible: true,
      totalContractCost: 160,
      variance: 40,
      flags: ["price_variance"],
      flaggedCount: 0,
      hasFindings: true,
    })
    expect(h.contractFindMany.mock.calls[0]![0].where.AND[1]).toEqual({ vendorId: VENDOR })
  })

  it("nulls every pricing field when a line is priced on a contract the vendor is only a grouped secondary on", async () => {
    const inv = invoice({
      lineItems: [line(), line({ id: "li-2", pricingContractId: "ctr-grouped-other-primary" })],
    })
    const [row] = await gateVendorInvoicePricing([inv], VENDOR, undefined)
    expect(row).toMatchObject({
      pricingVisible: false,
      totalContractCost: null,
      variance: null,
      variancePercent: null,
      offContractAmount: null,
      overPoAmount: null,
      flaggedCount: null,
      flags: [],
      hasFindings: false,
    })
  })

  it("nulls pricing for a restricted user when the pricing contract sits in a division they are not in", async () => {
    primaryContracts([])
    const inv = invoice({ lineItems: [line({ pricingContractId: "ctr-division-b" })] })
    const [row] = await gateVendorInvoicePricing([inv], VENDOR, ["div-a"])
    expect(row!.pricingVisible).toBe(false)
    expect(row!.variance).toBeNull()
    expect(h.contractFindMany.mock.calls[0]![0].where.AND[1]).toEqual({
      AND: [
        { vendorId: VENDOR },
        { OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: ["div-a"] } }] },
      ],
    })
  })

  it("nulls pricing on a PO-less submission priced through another vendor's contract, and on off-contract lines", async () => {
    const poLess = invoice({
      purchaseOrder: null,
      lineItems: [line({ pricingContractId: "ctr-someone-else" })],
    })
    const offContract = invoice({
      id: "inv-2",
      lineItems: [
        line({
          pricingContractId: null,
          contractPrice: null,
          varianceAmount: null,
          validationFlags: ["off_contract"],
        }),
      ],
    })
    const rows = await gateVendorInvoicePricing([poLess, offContract], VENDOR, undefined)
    expect(rows.map((r) => r.pricingVisible)).toEqual([false, false])
    expect(rows.every((r) => r.flags.length === 0)).toBe(true)
  })

  it("shows a duplicate flag only when the earlier invoice is one the caller can see", async () => {
    h.invoiceFindMany.mockResolvedValue([{ id: "inv-visible" }])
    const rows = await gateVendorInvoicePricing(
      [
        invoice({ id: "a", validationFlags: ["duplicate_invoice"], duplicateOfId: "inv-visible" }),
        invoice({ id: "b", validationFlags: ["possible_duplicate"], duplicateOfId: "inv-other-division" }),
        invoice({ id: "c", validationFlags: ["total_mismatch"] }),
      ],
      VENDOR,
      ["div-a"],
    )
    expect(rows.map((r) => r.flags.filter((f) => f !== "price_variance"))).toEqual([
      ["duplicate_invoice"],
      [],
      ["total_mismatch"],
    ])
    const where = h.invoiceFindMany.mock.calls[0]![0].where
    expect(where.AND[0]).toEqual({ id: { in: ["inv-visible", "inv-other-division"] }, vendorId: VENDOR })
    expect(where.AND[1]).toHaveProperty("OR")
  })

  it("never returns the facility's resolution note or line-level pricing ids", async () => {
    const [row] = await gateVendorInvoicePricing([invoice()], VENDOR, undefined)
    expect(Object.keys(row!).sort()).toEqual(
      [
        "createdAt",
        "disputeNote",
        "disputeStatus",
        "facility",
        "flaggedCount",
        "flags",
        "hasFindings",
        "id",
        "invoiceDate",
        "invoiceNumber",
        "lineItemCount",
        "offContractAmount",
        "overPoAmount",
        "pricingVisible",
        "purchaseOrder",
        "status",
        "totalContractCost",
        "totalInvoiceCost",
        "validated",
        "variance",
        "variancePercent",
      ].sort(),
    )
  })
})

describe("an invoice with no line items", () => {
  it("is never shown as a validated variance", async () => {
    expect(
      vendorInvoicePricingVisible(invoice({ lineItems: [] }), {
        primaryContractIds: new Set(["ctr-own"]),
      }),
    ).toBe(false)
    const [row] = await gateVendorInvoicePricing([invoice({ lineItems: [] })], VENDOR, undefined)
    expect(row).toMatchObject({ pricingVisible: false, variance: null, variancePercent: null })
  })
})
