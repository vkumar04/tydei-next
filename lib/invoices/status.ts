export const INVOICE_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  pending: "Pending review",
  verified: "Approved",
  validated: "Approved",
  approved: "Approved",
  paid: "Paid",
  disputed: "Disputed",
  void: "Void",
}

export function invoiceStatusLabel(status: string): string {
  return INVOICE_STATUS_LABEL[status] ?? status
}

export const AWAITING_REVIEW_STATUSES = ["pending", "submitted"] as const
export const APPROVED_STATUSES = ["verified", "validated", "approved"] as const

export function isAwaitingReview(status: string): boolean {
  return (AWAITING_REVIEW_STATUSES as readonly string[]).includes(status)
}

export function isApprovedStatus(status: string): boolean {
  return (APPROVED_STATUSES as readonly string[]).includes(status)
}

export const VOID_STATUS = "void"

export const VOID_INVOICE_LOCKED_MESSAGE =
  "This invoice is void. A void invoice cannot be re-validated or disputed."

export const DRAFT_STATUS = "draft"

export function isVoidStatus(status: string): boolean {
  return status === VOID_STATUS
}

export function isPaidStatus(status: string): boolean {
  return status === "paid"
}

export function isDisputeOpen(disputeStatus: string | null | undefined): boolean {
  return disputeStatus === "disputed"
}

export function isDisputeClosed(disputeStatus: string | null | undefined): boolean {
  return disputeStatus === "resolved" || disputeStatus === "rejected"
}

export function isReviewOpen(invoice: {
  status: string
  disputeStatus?: string | null
}): boolean {
  return isAwaitingReview(invoice.status) && !isDisputeClosed(invoice.disputeStatus)
}

export type VendorInvoiceBucket = "draft" | "sent" | "approved" | "paid" | "other"

export function vendorInvoiceBucket(status: string): VendorInvoiceBucket {
  if (status === "draft") return "draft"
  if (isAwaitingReview(status)) return "sent"
  if (isApprovedStatus(status)) return "approved"
  if (isPaidStatus(status)) return "paid"
  return "other"
}

export function isOutstandingForVendor(invoice: {
  status: string
  disputeStatus?: string | null
}): boolean {
  if (isDisputeOpen(invoice.disputeStatus) || invoice.status === "disputed") return false
  const bucket = vendorInvoiceBucket(invoice.status)
  return bucket === "draft" || bucket === "sent" || bucket === "approved"
}

export type VendorInvoiceTab = "draft" | "submitted" | "approved" | "paid" | "other"

export function vendorStatusTab(inv: { status: string }): VendorInvoiceTab {
  const bucket = vendorInvoiceBucket(inv.status)
  return bucket === "sent" ? "submitted" : bucket
}

export function isDisputedInvoice(inv: {
  status: string
  disputeStatus?: string | null
}): boolean {
  return inv.status === "disputed" || isDisputeOpen(inv.disputeStatus)
}

export function invoiceTabBuckets<
  T extends { status: string; disputeStatus?: string | null; hasFindings: boolean },
>(invoices: readonly T[]): {
  awaitingInvoices: T[]
  flaggedInvoices: T[]
  approvedInvoices: T[]
  disputedInvoices: T[]
} {
  const live = invoices.filter((i) => !isVoidStatus(i.status))
  return {
    awaitingInvoices: live.filter((i) => isAwaitingReview(i.status)),
    flaggedInvoices: live.filter((i) => i.hasFindings),
    approvedInvoices: live.filter((i) => isApprovedStatus(i.status) || isPaidStatus(i.status)),
    disputedInvoices: live.filter(
      (i) => isDisputeOpen(i.disputeStatus) || i.status === "disputed",
    ),
  }
}

export const NO_LINE_ITEMS_APPROVE_MESSAGE =
  "This invoice has no line items, so nothing was checked against contract pricing. Add its lines before approving."

export function allInvoicesTabLabel(total: number, voidCount: number): string {
  return voidCount > 0 ? `All (${total}, includes ${voidCount} void)` : `All (${total})`
}
