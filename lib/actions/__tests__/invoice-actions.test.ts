import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  poFindFirst: vi.fn(),
  vendorFindUnique: vi.fn(),
  invoiceFindFirst: vi.fn(),
  invoiceFindMany: vi.fn(),
  invoiceCreate: vi.fn(),
  invoiceUpdateMany: vi.fn(),
  lineFindFirst: vi.fn(),
  lineUpdate: vi.fn(),
  persist: vi.fn(),
  syncAlerts: vi.fn(),
  recompute: vi.fn(),
  logAudit: vi.fn(),
  executeRaw: vi.fn(),
  queryRaw: vi.fn(),
  auditCreate: vi.fn(),
}))

vi.mock("@/lib/db", () => {
  const prisma = {
    $executeRaw: h.executeRaw,
    auditLog: { create: h.auditCreate },
    $queryRaw: h.queryRaw,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
    purchaseOrder: { findFirst: h.poFindFirst },
    vendor: { findUnique: h.vendorFindUnique },
    invoice: {
      findFirst: h.invoiceFindFirst,
      findMany: h.invoiceFindMany,
      create: h.invoiceCreate,
      updateMany: h.invoiceUpdateMany,
    },
    invoiceLineItem: { findFirst: h.lineFindFirst, update: h.lineUpdate },
  }
  return { prisma }
})
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(),
}))
vi.mock("@/lib/audit", () => ({ logAudit: h.logAudit }))
vi.mock("@/lib/invoices/validation-store", () => ({
  persistInvoiceValidation: h.persist,
  computeInvoiceValidation: vi.fn(),
}))
vi.mock("@/lib/alerts/invoice-pricing-alerts", () => ({
  syncPricingErrorAlertsSafely: h.syncAlerts,
}))
vi.mock("@/lib/contracts/recompute/after-invoice-change", () => ({
  recomputeAccrualsAfterInvoiceChange: h.recompute,
}))

import {
  approveInvoice,
  flagInvoiceLineItem,
  importInvoice,
  markInvoicePaid,
  resolveInvoiceLineItem,
  revalidateInvoice,
  voidInvoice,
} from "@/lib/actions/invoices"

const BASE_INPUT = {
  facilityId: "fac-1",
  vendorId: "ven-1",
  invoiceNumber: "INV-1",
  invoiceDate: "2026-12-03",
  lineItems: [
    { inventoryDescription: "Widget", vendorItemNo: "W-1", invoicePrice: 10, invoiceQuantity: 2 },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  h.vendorFindUnique.mockResolvedValue({ id: "ven-1" })
  h.poFindFirst.mockResolvedValue(null)
  h.invoiceFindFirst.mockResolvedValue(null)
  h.invoiceCreate.mockResolvedValue({
    id: "inv-1",
    invoiceNumber: "INV-1",
    status: "pending",
    vendorId: "ven-1",
  })
  h.invoiceUpdateMany.mockResolvedValue({ count: 1 })
  h.executeRaw.mockResolvedValue(0)
  h.queryRaw.mockResolvedValue([])
  h.persist.mockResolvedValue({
    discrepancyCount: 2,
    invoiceFlags: ["duplicate_invoice"],
    totals: { lineFlags: ["price_variance"] },
    lineItems: [],
  })
})

describe("importInvoice returns typed results instead of throwing", () => {
  it("rejects an unknown PO number with the real message", async () => {
    const result = await importInvoice({ ...BASE_INPUT, poNumber: "PO-99999" })
    expect(result).toEqual({
      ok: false,
      error:
        'Purchase order "PO-99999" was not found for this facility. Clear the PO number to import without a PO link.',
      code: undefined,
    })
    expect(h.poFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { facilityId: "fac-1", poNumber: "PO-99999" } }),
    )
    expect(h.invoiceCreate).not.toHaveBeenCalled()
  })

  it("imports unlinked only when the caller explicitly asks for it", async () => {
    const result = await importInvoice({
      ...BASE_INPUT,
      poNumber: "PO-99999",
      unlinkMissingPo: true,
    })
    expect(result.ok).toBe(true)
    expect(h.invoiceCreate.mock.calls[0]![0].data.purchaseOrderId).toBeUndefined()
  })

  it("rejects a PO that belongs to another vendor", async () => {
    h.poFindFirst.mockResolvedValue({ id: "po-1", vendorId: "ven-other" })
    const result = await importInvoice({ ...BASE_INPUT, poNumber: "PO-00003" })
    expect(result).toMatchObject({ ok: false, error: 'PO "PO-00003" belongs to a different vendor' })
    expect(h.invoiceCreate).not.toHaveBeenCalled()
  })

  it("looks a PO id up inside the caller's facility", async () => {
    await importInvoice({ ...BASE_INPUT, purchaseOrderId: "po-foreign" })
    expect(h.poFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "po-foreign", facilityId: "fac-1" } }),
    )
    expect(h.invoiceCreate).not.toHaveBeenCalled()
  })

  it("rejects a duplicate invoice number under a per-number lock, normalized like the stored check", async () => {
    h.queryRaw.mockResolvedValue([{ id: "inv-0" }])
    h.invoiceFindFirst.mockResolvedValue({
      id: "inv-0",
      invoiceNumber: "INV-1",
      invoiceDate: new Date("2026-12-01T00:00:00Z"),
    })
    const result = await importInvoice({ ...BASE_INPUT, invoiceNumber: " in v-1 " })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.error).toMatch(/Invoice INV-1 from this vendor already exists/)
    const lockKey = h.executeRaw.mock.calls[0]!.slice(1)
    expect(lockKey).toEqual(["invoice-number:fac-1:ven-1:inv-1"])
    const sqlValues = h.queryRaw.mock.calls[0]!.slice(1)
    expect(sqlValues).toEqual(expect.arrayContaining(["fac-1", "ven-1", "void", "inv-1"]))
    expect(h.invoiceCreate).not.toHaveBeenCalled()
    expect(h.executeRaw.mock.invocationCallOrder[0]).toBeLessThan(h.queryRaw.mock.invocationCallOrder[0]!)
  })

  it("keeps credit quantities negative and stores the unit of measure and stated total", async () => {
    const result = await importInvoice({
      ...BASE_INPUT,
      statedTotal: 40,
      lineItems: [
        { inventoryDescription: "Widget", vendorItemNo: "W-1", invoicePrice: 10, invoiceQuantity: 3, uom: "bx" },
        { inventoryDescription: "Return", vendorItemNo: "W-1", invoicePrice: 10, invoiceQuantity: -1 },
      ],
    })
    expect(result.ok).toBe(true)
    const data = h.invoiceCreate.mock.calls[0]![0].data
    expect(data.totalInvoiceCost).toBe(20)
    expect(data.statedTotal).toBe(40)
    expect(data.lineItems.create).toEqual([
      expect.objectContaining({ invoiceQuantity: 3, uom: "BX", totalLineCost: 30 }),
      expect.objectContaining({ invoiceQuantity: -1, uom: null, totalLineCost: -10 }),
    ])
  })

  it("rejects a zero quantity", async () => {
    const result = await importInvoice({
      ...BASE_INPUT,
      lineItems: [{ inventoryDescription: "Widget", invoicePrice: 10, invoiceQuantity: 0 }],
    })
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Quantity cannot be zero/) })
  })

  it("reports the findings validation saved", async () => {
    const result = await importInvoice(BASE_INPUT)
    expect(result).toEqual({
      ok: true,
      data: {
        id: "inv-1",
        invoiceNumber: "INV-1",
        status: "pending",
        findingCount: 2,
        flags: ["price_variance", "duplicate_invoice"],
        validationError: null,
      },
    })
    expect(h.persist).toHaveBeenCalledWith("inv-1", "fac-1")
    expect(h.syncAlerts).toHaveBeenCalledWith("importInvoice", "fac-1")
  })

  it("surfaces a validation persist failure to the caller instead of swallowing it", async () => {
    h.persist.mockRejectedValue(new Error("numeric field overflow"))
    const result = await importInvoice(BASE_INPUT)
    expect(result).toMatchObject({
      ok: true,
      data: { id: "inv-1", findingCount: 0, validationError: "numeric field overflow" },
    })
    expect(h.recompute).toHaveBeenCalledWith("fac-1", ["ven-1"])
  })
})

const VALIDATED_AT = new Date("2026-12-02T10:00:00Z")

describe("approveInvoice", () => {
  function invoice(overrides: Record<string, unknown> = {}) {
    return {
      id: "inv-1",
      invoiceNumber: "INV-1",
      status: "pending",
      disputeStatus: "none",
      validatedAt: VALIDATED_AT,
      validationFlags: [],
      lineItems: [{ validationFlags: [] }],
      _count: { lineItems: 1 },
      ...overrides,
    }
  }

  it("refuses to approve an invoice with no line items", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ lineItems: [], _count: { lineItems: 0 } }))
    const result = await approveInvoice("inv-1")
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/no line items/) })
    expect(h.invoiceUpdateMany).not.toHaveBeenCalled()
  })

  it("blocks approval while the invoice has an open dispute", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ disputeStatus: "disputed" }))
    const result = await approveInvoice("inv-1")
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/open dispute/) })
    expect(h.invoiceUpdateMany).not.toHaveBeenCalled()
  })

  it("does not block approval on manually flagged lines", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ _count: { lineItems: 2 } }))
    const result = await approveInvoice("inv-1")
    expect(result.ok).toBe(true)
    expect(h.invoiceUpdateMany).toHaveBeenCalled()
  })

  it("shows a price-variance discrepancy without requiring an acknowledgement to approve", async () => {
    h.invoiceFindFirst.mockResolvedValue(
      invoice({ lineItems: [{ validationFlags: ["price_variance"] }] }),
    )
    const result = await approveInvoice("inv-1")
    expect(result.ok).toBe(true)
  })

  it("approves a vendor-submitted invoice and one whose dispute was closed", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ status: "submitted", disputeStatus: "resolved" }))
    const result = await approveInvoice("inv-1")
    expect(result).toEqual({
      ok: true,
      data: { id: "inv-1", invoiceNumber: "INV-1", status: "verified" },
    })
    expect(h.invoiceUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "inv-1",
        facilityId: "fac-1",
        status: "submitted",
        disputeStatus: { not: "disputed" },
        validatedAt: VALIDATED_AT,
      },
      data: { status: "verified" },
    })
    expect(h.syncAlerts).toHaveBeenCalledWith("approveInvoice", "fac-1")
  })

  it("does not approve an invoice that is already approved or belongs to another facility", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ status: "verified" }))
    expect(await approveInvoice("inv-1")).toMatchObject({ ok: false })
    h.invoiceFindFirst.mockResolvedValue(null)
    expect(await approveInvoice("inv-foreign")).toMatchObject({ ok: false, error: "Invoice not found" })
    expect(h.invoiceFindFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { id: "inv-foreign", facilityId: "fac-1" } }),
    )
  })

  it("refuses an invoice that has never been validated", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice({ validatedAt: null }))
    expect(await approveInvoice("inv-1")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/has not been validated/),
    })
    expect(h.invoiceUpdateMany).not.toHaveBeenCalled()
  })

  it("requires an acknowledgement with a reason while findings are open, and audits it", async () => {
    const withFindings = invoice({
      validationFlags: ["duplicate_invoice"],
      lineItems: [{ validationFlags: ["price_variance", "quantity_over_po"] }, { validationFlags: [] }],
    })
    h.invoiceFindFirst.mockResolvedValue(withFindings)
    const refused = await approveInvoice("inv-1")
    expect(refused).toMatchObject({
      ok: false,
      error: expect.stringMatching(/open findings \(Duplicate, Over PO quantity\)/),
    })
    expect(await approveInvoice("inv-1", { reason: "   " })).toMatchObject({ ok: false })
    expect(h.invoiceUpdateMany).not.toHaveBeenCalled()

    const approved = await approveInvoice("inv-1", { reason: "Credit memo CM-12 covers it" })
    expect(approved.ok).toBe(true)
    expect(h.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "invoice.approved",
        metadata: expect.objectContaining({
          acknowledgedFindings: ["duplicate_invoice", "quantity_over_po"],
          acknowledgementReason: "Credit memo CM-12 covers it",
        }),
      }),
    )
  })

  it("reports a dispute opened between the read and the write", async () => {
    h.invoiceFindFirst.mockResolvedValue(invoice())
    h.invoiceUpdateMany.mockResolvedValue({ count: 0 })
    expect(await approveInvoice("inv-1")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/changed while it was being approved/),
    })
    expect(h.logAudit).not.toHaveBeenCalled()
  })
})

describe("markInvoicePaid", () => {
  it("moves an approved invoice to paid and audits it", async () => {
    h.invoiceFindFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-1",
      status: "verified",
      disputeStatus: "none",
      validatedAt: VALIDATED_AT,
      validationFlags: [],
      lineItems: [],
    })
    const result = await markInvoicePaid("inv-1")
    expect(result).toMatchObject({ ok: true, data: { status: "paid" } })
    expect(h.invoiceUpdateMany.mock.calls[0]![0].data).toMatchObject({ status: "paid" })
    expect(h.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "invoice.marked_paid", entityId: "inv-1" }),
    )
  })

  it("requires an acknowledgement before paying an invoice with open findings", async () => {
    h.invoiceFindFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-1",
      status: "verified",
      disputeStatus: "none",
      validatedAt: VALIDATED_AT,
      validationFlags: [],
      lineItems: [{ validationFlags: ["off_contract"] }],
    })
    expect(await markInvoicePaid("inv-1")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Acknowledge them with a reason before marking it paid/),
    })
    expect(await markInvoicePaid("inv-1", { reason: "Approved spot buy" })).toMatchObject({ ok: true })
    expect(h.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "invoice.marked_paid",
        metadata: expect.objectContaining({ acknowledgedFindings: ["off_contract"] }),
      }),
    )
  })

  it("refuses an invoice that was never approved", async () => {
    h.invoiceFindFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-1",
      status: "pending",
      disputeStatus: "none",
    })
    expect(await markInvoicePaid("inv-1")).toMatchObject({
      ok: false,
      error: "Only approved invoices can be marked paid",
    })
  })
})

describe("line flag and resolve write audit rows", () => {
  const line = {
    id: "line-1",
    invoiceId: "inv-1",
    vendorItemNo: "W-1",
    isFlagged: false,
    invoice: { invoiceNumber: "INV-1", status: "pending" },
  }

  it("flags a line inside the caller's facility and audits it", async () => {
    h.lineFindFirst.mockResolvedValue(line)
    const result = await flagInvoiceLineItem("line-1", "  wrong price  ")
    expect(result).toEqual({ ok: true, data: { lineItemId: "line-1", invoiceId: "inv-1" } })
    expect(h.lineFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "line-1", invoice: { facilityId: "fac-1" } } }),
    )
    expect(h.lineUpdate).toHaveBeenCalledWith({
      where: { id: "line-1", invoice: { facilityId: "fac-1" } },
      data: { isFlagged: true, notes: "wrong price" },
    })
    expect(h.logAudit).toHaveBeenCalledWith({
      userId: "user-1",
      action: "invoice.line_flagged",
      entityType: "invoice",
      entityId: "inv-1",
      metadata: {
        invoiceNumber: "INV-1",
        lineItemId: "line-1",
        vendorItemNo: "W-1",
        wasFlagged: false,
        noteLength: 11,
      },
    })
  })

  it("resolves a line and audits it", async () => {
    h.lineFindFirst.mockResolvedValue({ ...line, isFlagged: true })
    const result = await resolveInvoiceLineItem("line-1")
    expect(result.ok).toBe(true)
    expect(h.lineUpdate.mock.calls[0]![0].data).toEqual({ isFlagged: false })
    expect(h.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "invoice.line_resolved", entityId: "inv-1" }),
    )
  })

  it("refuses to flag or resolve a line on a void invoice", async () => {
    h.lineFindFirst.mockResolvedValue({ ...line, invoice: { invoiceNumber: "INV-1", status: "void" } })
    expect(await flagInvoiceLineItem("line-1")).toMatchObject({ ok: false, error: expect.stringMatching(/void/i) })
    expect(await resolveInvoiceLineItem("line-1")).toMatchObject({ ok: false, error: expect.stringMatching(/void/i) })
    expect(h.lineUpdate).not.toHaveBeenCalled()
  })

  it("returns a typed error for a line in another facility and writes nothing", async () => {
    h.lineFindFirst.mockResolvedValue(null)
    expect(await flagInvoiceLineItem("line-foreign")).toMatchObject({
      ok: false,
      error: "Invoice line not found",
    })
    expect(h.lineUpdate).not.toHaveBeenCalled()
    expect(h.logAudit).not.toHaveBeenCalled()
  })
})

describe("voidInvoice", () => {
  const target = {
    id: "inv-1",
    invoiceNumber: "INV-1",
    status: "pending",
    disputeStatus: "none",
    vendorId: "ven-1",
    purchaseOrderId: "po-1",
    createdAt: new Date("2026-12-01T10:00:00Z"),
  }

  it("writes no audit row when the status update loses a race", async () => {
    h.invoiceFindFirst.mockResolvedValue(target)
    h.invoiceUpdateMany.mockResolvedValue({ count: 0 })
    expect(await voidInvoice({ invoiceId: "inv-1", reason: "entered twice" })).toMatchObject({ ok: false })
    expect(h.auditCreate).not.toHaveBeenCalled()
    expect(h.persist).not.toHaveBeenCalled()
  })

  it("requires a reason and refuses paid or already-void invoices", async () => {
    expect(await voidInvoice({ invoiceId: "inv-1", reason: " " })).toMatchObject({
      ok: false,
      error: "A reason is required to void an invoice",
    })
    h.invoiceFindFirst.mockResolvedValue({ ...target, status: "paid" })
    expect(await voidInvoice({ invoiceId: "inv-1", reason: "entered twice" })).toMatchObject({
      ok: false,
      error: "A paid invoice cannot be voided",
    })
    h.invoiceFindFirst.mockResolvedValue({ ...target, status: "void" })
    expect(await voidInvoice({ invoiceId: "inv-1", reason: "entered twice" })).toMatchObject({ ok: false })
    expect(h.invoiceUpdateMany).not.toHaveBeenCalled()
  })

  it("voids inside the caller's facility, audits the reason and re-validates later invoices on the same PO", async () => {
    h.invoiceFindFirst.mockResolvedValue(target)
    h.invoiceFindMany.mockResolvedValue([{ id: "inv-2" }, { id: "inv-3" }])
    const result = await voidInvoice({ invoiceId: "inv-1", reason: "entered twice" })
    expect(result).toEqual({ ok: true, data: { id: "inv-1", invoiceNumber: "INV-1", status: "void" } })
    expect(h.invoiceFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "inv-1", facilityId: "fac-1" } }),
    )
    expect(h.invoiceUpdateMany).toHaveBeenCalledWith({
      where: { id: "inv-1", facilityId: "fac-1", status: "pending" },
      data: { status: "void" },
    })
    expect(h.auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "invoice.voided",
        entityId: "inv-1",
        metadata: expect.objectContaining({ reason: "entered twice", previousStatus: "pending" }),
      }),
    })
    expect(h.invoiceUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(h.auditCreate.mock.invocationCallOrder[0]!)
    const where = h.invoiceFindMany.mock.calls[0]![0].where
    expect(where).toMatchObject({ facilityId: "fac-1", status: { not: "void" } })
    expect(where.OR).toEqual([{ duplicateOfId: "inv-1" }, { purchaseOrderId: "po-1" }])
    expect(h.persist.mock.calls.map((c) => c[0])).toEqual(["inv-2", "inv-3"])
    expect(h.recompute).toHaveBeenCalledWith("fac-1", ["ven-1"])
  })
})

describe("voidInvoice closes an open dispute", () => {
  it("marks the dispute resolved in the same write and records it in the audit row", async () => {
    h.invoiceFindFirst.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-1",
      status: "disputed",
      disputeStatus: "disputed",
      vendorId: "ven-1",
      purchaseOrderId: null,
      createdAt: new Date("2026-12-01T10:00:00Z"),
    })
    h.invoiceFindMany.mockResolvedValue([])
    const result = await voidInvoice({ invoiceId: "inv-1", reason: "entered twice" })
    expect(result.ok).toBe(true)
    expect(h.invoiceUpdateMany).toHaveBeenCalledWith({
      where: { id: "inv-1", facilityId: "fac-1", status: "disputed" },
      data: { status: "void", disputeStatus: "resolved" },
    })
    expect(h.auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: expect.objectContaining({ disputeResolvedByVoid: true }),
      }),
    })
  })
})

describe("revalidateInvoice", () => {
  it("refuses a void invoice without re-running validation", async () => {
    h.invoiceFindFirst.mockResolvedValue({ status: "void" })
    expect(await revalidateInvoice("inv-1")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/void/i),
    })
    expect(h.invoiceFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "inv-1", facilityId: "fac-1" } }),
    )
    expect(h.persist).not.toHaveBeenCalled()
  })

  it("re-validates an invoice that is not void", async () => {
    h.invoiceFindFirst.mockResolvedValue({ status: "pending" })
    expect(await revalidateInvoice("inv-1")).toMatchObject({ ok: true })
    expect(h.persist).toHaveBeenCalledWith("inv-1", "fac-1")
  })
})
