import type Stripe from "stripe"
import { toStripeInvoiceRow, type StripeInvoiceRow } from "@/lib/billing/stripe-rows"
import { summarizeInvoices } from "@/lib/billing/invoice-summary"

export const INVOICE_PAGE_SIZE = 25
export const INVOICE_EXPORT_CAP = 10_000
export const INVOICE_SUMMARY_CAP = 10_000
export const PAID_WINDOW_DAYS = 30

export interface StripeInvoicePage {
  invoices: StripeInvoiceRow[]
  hasMore: boolean
  nextCursor: string | null
  pageSize: number
}

export interface StripeInvoiceSummary {
  paid: number
  pending: number
  overdue: number
  outstanding: number
  paidWindowDays: number
  truncated: boolean
  cap: number
}

export interface StripeInvoiceExport {
  invoices: StripeInvoiceRow[]
  total: number
  truncated: boolean
  cap: number
}

async function walkInvoices(
  stripe: Stripe,
  params: Stripe.InvoiceListParams,
  cap: number,
): Promise<{ rows: StripeInvoiceRow[]; truncated: boolean }> {
  const rows: StripeInvoiceRow[] = []
  for await (const invoice of stripe.invoices.list({ ...params, limit: 100 })) {
    if (rows.length >= cap) return { rows, truncated: true }
    rows.push(toStripeInvoiceRow(invoice))
  }
  return { rows, truncated: false }
}

export async function loadInvoicePage(
  stripe: Stripe,
  startingAfter?: string,
): Promise<StripeInvoicePage> {
  const page = await stripe.invoices.list({
    limit: INVOICE_PAGE_SIZE,
    ...(startingAfter ? { starting_after: startingAfter } : {}),
  })
  const invoices = page.data.map(toStripeInvoiceRow)
  return {
    invoices,
    hasMore: page.has_more,
    nextCursor: page.has_more ? (invoices.at(-1)?.id ?? null) : null,
    pageSize: INVOICE_PAGE_SIZE,
  }
}

export async function loadInvoiceSummary(
  stripe: Stripe,
  now: Date,
): Promise<StripeInvoiceSummary> {
  const paidSince = Math.floor(now.getTime() / 1000) - PAID_WINDOW_DAYS * 86_400
  const [open, uncollectible, paid] = await Promise.all([
    walkInvoices(stripe, { status: "open" }, INVOICE_SUMMARY_CAP),
    walkInvoices(stripe, { status: "uncollectible" }, INVOICE_SUMMARY_CAP),
    walkInvoices(stripe, { status: "paid", created: { gte: paidSince } }, INVOICE_SUMMARY_CAP),
  ])
  const summary = summarizeInvoices([...open.rows, ...uncollectible.rows, ...paid.rows], now)
  return {
    paid: summary.paid,
    pending: summary.pending,
    overdue: summary.overdue,
    outstanding: summary.pending + summary.overdue,
    paidWindowDays: PAID_WINDOW_DAYS,
    truncated: open.truncated || uncollectible.truncated || paid.truncated,
    cap: INVOICE_SUMMARY_CAP,
  }
}

export async function loadInvoicesForExport(stripe: Stripe): Promise<StripeInvoiceExport> {
  const { rows, truncated } = await walkInvoices(stripe, {}, INVOICE_EXPORT_CAP)
  return { invoices: rows, total: rows.length, truncated, cap: INVOICE_EXPORT_CAP }
}
