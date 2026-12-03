import { isInvoiceLevelFlag, isInvoiceLineFlag, type InvoiceFlag } from "@/lib/invoices/validation"

export interface FindingAcknowledgement {
  reason: string
}

export function openInvoiceFindings(invoice: {
  validationFlags: readonly string[]
  lineItems: ReadonlyArray<{ validationFlags: readonly string[] }>
}): InvoiceFlag[] {
  const seen = new Set<InvoiceFlag>()
  for (const li of invoice.lineItems) {
    for (const f of li.validationFlags) if (isInvoiceLineFlag(f)) seen.add(f)
  }
  for (const f of invoice.validationFlags) if (isInvoiceLevelFlag(f)) seen.add(f)
  return [...seen].sort()
}
