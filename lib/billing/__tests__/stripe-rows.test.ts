import { describe, expect, it } from "vitest"
import type Stripe from "stripe"
import { invoicePeriodLabel, toStripeInvoiceRow } from "../stripe-rows"

const JAN_31_2026 = 1769817600
const FEB_28_2026 = 1772236800

describe("invoicePeriodLabel", () => {
  it("collapses a same-month period to one label", () => {
    expect(invoicePeriodLabel(JAN_31_2026 - 10 * 86400, JAN_31_2026 - 86400)).toBe("Jan 2026")
  })

  it("renders a range across months", () => {
    expect(invoicePeriodLabel(JAN_31_2026 - 86400, FEB_28_2026)).toBe("Jan 2026 - Feb 2026")
  })

  it("labels by the UTC month, not the server's timezone", () => {
    const FEB_1_2026_UTC = 1769904000
    expect(invoicePeriodLabel(FEB_1_2026_UTC, FEB_1_2026_UTC + 60)).toBe("Feb 2026")
    expect(invoicePeriodLabel(FEB_1_2026_UTC - 1800, FEB_1_2026_UTC - 60)).toBe("Jan 2026")
  })

  it("returns null when either bound is missing", () => {
    expect(invoicePeriodLabel(0, FEB_28_2026)).toBeNull()
  })
})

describe("toStripeInvoiceRow", () => {
  it("maps the typed period fields without casts", () => {
    const inv = {
      id: "in_1",
      customer_email: "a@b.co",
      customer_name: "Acme",
      amount_due: 12345,
      amount_paid: 12345,
      amount_remaining: 0,
      due_date: FEB_28_2026,
      status: "paid",
      created: JAN_31_2026,
      period_start: JAN_31_2026 - 86400,
      period_end: FEB_28_2026,
      invoice_pdf: "https://pdf",
    } as unknown as Stripe.Invoice
    expect(toStripeInvoiceRow(inv)).toEqual({
      id: "in_1",
      customerEmail: "a@b.co",
      customerName: "Acme",
      amount: 123.45,
      amountPaid: 123.45,
      amountRemaining: 0,
      status: "paid",
      date: "2026-01-31T00:00:00.000Z",
      dueDate: "2026-02-28T00:00:00.000Z",
      period: "Jan 2026 - Feb 2026",
      pdfUrl: "https://pdf",
    })
  })

  it("keeps the due date null when Stripe has none", () => {
    const inv = { id: "in_2", status: "open", created: JAN_31_2026, period_start: 0, period_end: 0 } as unknown as Stripe.Invoice
    expect(toStripeInvoiceRow(inv).dueDate).toBeNull()
  })
})
