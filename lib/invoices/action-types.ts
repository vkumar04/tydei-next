import type { InvoiceFlag } from "@/lib/invoices/validation"

export class InvoiceActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvoiceActionError"
  }
}

export interface InvoiceWriteResult {
  id: string
  invoiceNumber: string
  status: string
}

export interface InvoiceDisputeResult {
  id: string
  invoiceNumber: string
  disputeStatus: "disputed" | "resolved" | "rejected"
}

export interface VendorInvoiceSubmitResult extends InvoiceWriteResult {
  findingCount: number | null
}

export interface InvoiceImportResult extends InvoiceWriteResult {
  findingCount: number
  flags: InvoiceFlag[]
  validationError: string | null
}

export interface InvoiceRevalidateResult {
  invoiceId: string
  lineItemsUpdated: number
  findingCount: number
  flags: InvoiceFlag[]
}

export interface InvoiceRevalidateAllResult {
  invoicesProcessed: number
  failures: { invoiceNumber: string; error: string }[]
}

export interface PurchaseOrderLookup {
  poNumber: string
  found: boolean
  vendorId: string | null
}

export function importToastMessage(result: InvoiceImportResult): string {
  if (result.findingCount === 0) return `Invoice ${result.invoiceNumber} imported — no findings`
  return `Invoice ${result.invoiceNumber} imported — ${result.findingCount} finding${result.findingCount === 1 ? "" : "s"} to review`
}
