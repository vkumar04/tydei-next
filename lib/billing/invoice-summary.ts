import type { StripeInvoiceRow } from "@/lib/billing/stripe-rows"

export type InvoiceBucket = "paid" | "pending" | "overdue" | "excluded"

export interface InvoiceSummary {
  paid: number
  pending: number
  overdue: number
  totalInvoiced: number
}

export function invoiceBucket(row: StripeInvoiceRow, now: Date): InvoiceBucket {
  if (row.status === "paid") return "paid"
  if (row.status === "uncollectible") return "overdue"
  if (row.status !== "open") return "excluded"
  if (row.dueDate && new Date(row.dueDate).getTime() < now.getTime()) return "overdue"
  return "pending"
}

export function summarizeInvoices(rows: StripeInvoiceRow[], now: Date): InvoiceSummary {
  let paid = 0
  let pending = 0
  let overdue = 0
  for (const row of rows) {
    const bucket = invoiceBucket(row, now)
    if (bucket === "paid") paid += row.amountPaid
    else if (bucket === "pending") pending += row.amountRemaining
    else if (bucket === "overdue") overdue += row.amountRemaining
  }
  return { paid, pending, overdue, totalInvoiced: paid + pending + overdue }
}
