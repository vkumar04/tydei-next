import { describe, expect, it } from "vitest"
import { invoiceTabBuckets } from "@/lib/invoices/status"
import { vendorInvoiceDraftState } from "@/lib/invoices/vendor-invoice-draft"

describe("invoiceTabBuckets", () => {
  const row = (id: string, status: string, hasFindings: boolean, disputeStatus = "none") => ({
    id,
    status,
    hasFindings,
    disputeStatus,
  })

  it("leaves a void invoice out of every review tab", () => {
    const buckets = invoiceTabBuckets([
      row("void-flagged", "void", true, "disputed"),
      row("live-flagged", "pending", true),
      row("approved", "approved", false),
      row("disputed", "pending", false, "disputed"),
    ])
    expect(buckets.flaggedInvoices.map((r) => r.id)).toEqual(["live-flagged"])
    expect(buckets.awaitingInvoices.map((r) => r.id)).toEqual(["live-flagged", "disputed"])
    expect(buckets.approvedInvoices.map((r) => r.id)).toEqual(["approved"])
    expect(buckets.disputedInvoices.map((r) => r.id)).toEqual(["disputed"])
  })
})

describe("vendorInvoiceDraftState", () => {
  const draft = (over: Partial<Record<"itemNumber" | "description" | "quantity" | "uom" | "unitPrice", string>> = {}) => ({
    itemNumber: "",
    description: "",
    quantity: "1",
    uom: "EA",
    unitPrice: "",
    ...over,
  })

  it("treats an untouched draft as empty", () => {
    expect(vendorInvoiceDraftState(draft())).toEqual({ kind: "empty" })
    expect(vendorInvoiceDraftState(draft({ quantity: "" }))).toEqual({ kind: "empty" })
  })

  it("blocks a draft where only the quantity was typed", () => {
    expect(vendorInvoiceDraftState(draft({ quantity: "5" }))).toMatchObject({ kind: "incomplete" })
  })

  it("returns the line for a complete draft so submit can include it", () => {
    expect(vendorInvoiceDraftState(draft({ itemNumber: " SKU-1 ", unitPrice: "12.5", quantity: "3" }))).toEqual({
      kind: "complete",
      line: { itemNumber: "SKU-1", description: "", quantity: 3, uom: "EA", unitPrice: 12.5 },
    })
  })

  it("flags a started but unfinished draft", () => {
    expect(vendorInvoiceDraftState(draft({ itemNumber: "SKU-1" }))).toMatchObject({ kind: "incomplete" })
    expect(vendorInvoiceDraftState(draft({ unitPrice: "4" }))).toMatchObject({ kind: "incomplete" })
    expect(vendorInvoiceDraftState(draft({ itemNumber: "SKU-1", unitPrice: "4", quantity: "0" }))).toMatchObject({
      kind: "incomplete",
    })
  })
})
