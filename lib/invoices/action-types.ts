import type { InvoiceFlag } from "@/lib/invoices/validation"
import { UserFacingError } from "@/lib/action-result"

export class InvoiceActionError extends UserFacingError {
  constructor(message: string) {
    super(message)
    this.name = "InvoiceActionError"
  }
}

export interface InvoiceWriteResult {
  id: string
  invoiceNumber: string
  status: string
  warning?: string
}

export interface InvoiceDisputeResult {
  id: string
  invoiceNumber: string
  disputeStatus: "disputed" | "resolved" | "rejected"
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
  nextCursor: string | null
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
