import type Stripe from "stripe"

export interface StripeInvoiceRow {
  id: string
  customerEmail: string | null
  customerName: string | null
  amount: number
  amountPaid: number
  amountRemaining: number
  status: string
  date: string
  dueDate: string | null
  period: string | null
  pdfUrl: string | null
}

const monthYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

export function invoicePeriodLabel(periodStart: number, periodEnd: number): string | null {
  if (!periodStart || !periodEnd) return null
  const start = monthYear.format(new Date(periodStart * 1000))
  const end = monthYear.format(new Date(periodEnd * 1000))
  return start === end ? start : `${start} - ${end}`
}

export function toStripeInvoiceRow(inv: Stripe.Invoice): StripeInvoiceRow {
  return {
    id: inv.id,
    customerEmail: inv.customer_email,
    customerName: inv.customer_name ?? null,
    amount: (inv.amount_due ?? 0) / 100,
    amountPaid: (inv.amount_paid ?? 0) / 100,
    amountRemaining: (inv.amount_remaining ?? 0) / 100,
    status: inv.status ?? "unknown",
    date: new Date((inv.created ?? 0) * 1000).toISOString(),
    dueDate: inv.due_date ? new Date(inv.due_date * 1000).toISOString() : null,
    period: invoicePeriodLabel(inv.period_start, inv.period_end),
    pdfUrl: inv.invoice_pdf ?? null,
  }
}

export interface VendorInvoiceRow {
  id: string
  number: string | null
  date: string
  period: string | null
  status: string
  amount: number
  currency: string
  hostedUrl: string | null
  pdfUrl: string | null
}

export function toVendorInvoiceRow(inv: Stripe.Invoice): VendorInvoiceRow {
  return {
    id: inv.id,
    number: inv.number ?? null,
    date: new Date((inv.created ?? 0) * 1000).toISOString(),
    period: invoicePeriodLabel(inv.period_start, inv.period_end),
    status: inv.status ?? "unknown",
    amount: (inv.amount_due ?? 0) / 100,
    currency: (inv.currency ?? "usd").toUpperCase(),
    hostedUrl: inv.hosted_invoice_url ?? null,
    pdfUrl: inv.invoice_pdf ?? null,
  }
}
