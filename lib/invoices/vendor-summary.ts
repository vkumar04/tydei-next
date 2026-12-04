import {
  DRAFT_STATUS,
  VOID_STATUS,
  isDisputedInvoice,
  isOutstandingForVendor,
  isPaidStatus,
  vendorStatusTab,
} from "@/lib/invoices/status"
import { roundToCents } from "@/lib/money/round"

export type VendorInvoiceTabCounts = Record<
  "all" | "draft" | "submitted" | "approved" | "paid" | "disputed",
  number
>

export interface VendorInvoiceSummary {
  totalCount: number
  totalInvoiced: number
  paidAmount: number
  outstandingAmount: number
  disputedCount: number
  drafts: { count: number; amount: number }
  tabCounts: VendorInvoiceTabCounts
}

export const EMPTY_VENDOR_INVOICE_SUMMARY: VendorInvoiceSummary = {
  totalCount: 0,
  totalInvoiced: 0,
  paidAmount: 0,
  outstandingAmount: 0,
  disputedCount: 0,
  drafts: { count: 0, amount: 0 },
  tabCounts: { all: 0, draft: 0, submitted: 0, approved: 0, paid: 0, disputed: 0 },
}

export interface VendorInvoiceSummaryGroup {
  status: string
  disputeStatus: string | null
  count: number
  amount: number
}

export function summarizeVendorInvoiceGroups(
  groups: readonly VendorInvoiceSummaryGroup[],
): VendorInvoiceSummary {
  let totalCount = 0
  let totalInvoiced = 0
  let paidAmount = 0
  let outstandingAmount = 0
  let disputedCount = 0
  let draftCount = 0
  let draftAmount = 0
  let voidCount = 0
  const tabCounts: VendorInvoiceTabCounts = {
    all: 0,
    draft: 0,
    submitted: 0,
    approved: 0,
    paid: 0,
    disputed: 0,
  }
  for (const g of groups) {
    if (g.status === VOID_STATUS) {
      voidCount += g.count
      continue
    }
    if (g.status === DRAFT_STATUS) {
      draftCount += g.count
      draftAmount += g.amount
      continue
    }
    totalCount += g.count
    totalInvoiced += g.amount
    if (isPaidStatus(g.status)) paidAmount += g.amount
    else if (isOutstandingForVendor(g)) outstandingAmount += g.amount
    if (isDisputedInvoice(g)) disputedCount += g.count
    const tab = vendorStatusTab(g)
    if (tab !== "other") tabCounts[tab] += g.count
  }
  tabCounts.draft = draftCount
  tabCounts.all = totalCount + draftCount + voidCount
  tabCounts.disputed = disputedCount
  return {
    totalCount,
    totalInvoiced: roundToCents(totalInvoiced),
    paidAmount: roundToCents(paidAmount),
    outstandingAmount: roundToCents(outstandingAmount),
    disputedCount,
    drafts: { count: draftCount, amount: roundToCents(draftAmount) },
    tabCounts,
  }
}
