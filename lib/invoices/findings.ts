import {
  isInvoiceLevelFlag,
  isInvoiceLineFlag,
  type InvoiceFlag,
} from "@/lib/invoices/validation"

export interface FindingAcknowledgement {
  reason: string
}

export const FINDINGS_SHOWN_ONLY: ReadonlySet<InvoiceFlag> = new Set<InvoiceFlag>([
  "price_variance",
])

export function findingsNeedingAcknowledgement(
  flags: readonly InvoiceFlag[],
): InvoiceFlag[] {
  return flags.filter((f) => !FINDINGS_SHOWN_ONLY.has(f))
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
  return findingsNeedingAcknowledgement([...seen].sort())
}
