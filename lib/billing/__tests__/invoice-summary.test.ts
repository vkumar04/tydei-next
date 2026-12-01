import { describe, expect, it } from "vitest"
import type { StripeInvoiceRow } from "../stripe-rows"
import { invoiceBucket, summarizeInvoices } from "../invoice-summary"

const NOW = new Date("2026-12-01T12:00:00Z")

function row(overrides: Partial<StripeInvoiceRow>): StripeInvoiceRow {
  return {
    id: "in_1",
    customerEmail: null,
    customerName: null,
    amount: 100,
    amountPaid: 0,
    amountRemaining: 100,
    status: "open",
    date: "2026-11-01T00:00:00.000Z",
    dueDate: null,
    period: null,
    pdfUrl: null,
    ...overrides,
  }
}

describe("invoiceBucket", () => {
  it("never counts void or draft invoices", () => {
    expect(invoiceBucket(row({ status: "void" }), NOW)).toBe("excluded")
    expect(invoiceBucket(row({ status: "draft" }), NOW)).toBe("excluded")
  })

  it("treats an open invoice past its due date as overdue", () => {
    expect(invoiceBucket(row({ dueDate: "2026-11-30T00:00:00.000Z" }), NOW)).toBe("overdue")
  })

  it("treats an open invoice not yet due, or with no due date, as pending", () => {
    expect(invoiceBucket(row({ dueDate: "2026-12-15T00:00:00.000Z" }), NOW)).toBe("pending")
    expect(invoiceBucket(row({}), NOW)).toBe("pending")
  })

  it("treats uncollectible as overdue", () => {
    expect(invoiceBucket(row({ status: "uncollectible" }), NOW)).toBe("overdue")
  })
})

describe("summarizeInvoices", () => {
  it("sums paid amounts and remaining balances, excluding void", () => {
    const summary = summarizeInvoices(
      [
        row({ id: "a", status: "paid", amountPaid: 499, amountRemaining: 0 }),
        row({ id: "b", amountRemaining: 250, dueDate: "2026-12-10T00:00:00.000Z" }),
        row({ id: "c", amountRemaining: 75, dueDate: "2026-11-01T00:00:00.000Z" }),
        row({ id: "d", status: "void", amountRemaining: 1000 }),
      ],
      NOW,
    )
    expect(summary).toEqual({ paid: 499, pending: 250, overdue: 75, totalInvoiced: 824 })
  })
})
