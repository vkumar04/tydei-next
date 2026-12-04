# lib/invoices — invoice validation

Root rules in `/AGENTS.md` apply, in particular "A SKU on several contracts
resolves by one rule", "A void invoice counts nowhere" and the
vendor-division rules for invoices. The actions live in
`lib/actions/invoices.ts` (facility) and `lib/actions/vendor-invoices.ts`
(vendor).

## One reducer, one writer

- `validateInvoiceLines` and `invoiceValidationTotals` (`validation.ts`) own
  every invoice finding and dollar: line flags (`INVOICE_LINE_FLAGS`: price
  variance, off-contract, unit mismatch, quantity over the PO, ambiguous
  contract) and invoice flags (`INVOICE_LEVEL_FLAGS`: duplicate, possible
  duplicate, stated-total mismatch).
- `persistInvoiceValidation` (`validation-store.ts`) is the only writer of the
  stored result (`contractPrice`, `variancePercent`, `varianceAmount`,
  `poExcess*`, `validationFlags`, `pricingContractId`, `Invoice.validatedAt`).
  The list, export, summary cards and `pricing_error` alerts read those
  columns through `invoiceRowValidation` / `summarizeInvoices`
  (`list-row.ts`); the detail page computes live through the same reducer.
- An invoice with no `validatedAt` is "Not validated" — never a match — and a
  line with no contract price is off-contract, never priced at its own
  invoice price.

## Rules

- **Which contract prices a line.** `resolveSkuContract` over the candidates
  from `loadPricingBySku` (`facilityPOContractWhere` +
  `loadContractPricesBySku` on the invoice date, the same loader as PO
  lines). Links are the PO line's `contractId`, then the PO's, else the
  first match (`first_match`), as before Dec 1. The line stores and shows the
  contract used, how it was chosen (`CONTRACT_SOURCE_LABEL`) and how many
  other contracts carry the SKU. `ambiguous_contract` is no longer produced;
  it stays readable for findings stored before the revert.
- **Price variance.** A line's severity is ≤2% acceptable, ≤5% warning, >5%
  critical (`severityFor`), and only a critical line (over 5%) carries the
  `price_variance` finding. That finding is shown, not blocking: it never
  needs an acknowledgement to approve or pay (`FINDINGS_SHOWN_ONLY`,
  `findingsNeedingAcknowledgement`, `lib/invoices/findings.ts`).
- **Units.** When the line and the contract (or PO line) both state a unit
  and it is the same (case- and space-insensitive, `normalizeUom`), any price
  difference is a price variance. Only when one side is missing or the units
  differ is a unit inferred, by `computeCogSavings`'s near-integer-multiple
  rule (`unitFactor`); a mismatched line gets `uom_mismatch`, $0 variance
  and no percent. A stored percent is clamped to the column
  (`clampVariancePercent`, `MAX_STORED_VARIANCE_PERCENT`).
- **PO quantity.** A line is over the PO when its quantity exceeds what the
  PO line has left after every earlier invoice on the same PO (ordered by
  `createdAt`, then id), whatever its approval state, except drafts, void
  invoices and invoices that repeat an earlier invoice number. Credits
  (negative quantities) give quantity back; lines in another unit are
  converted to PO units first. A summary counts the overcharge on units
  beyond the PO once (`billedOver`), not in both totals.
- **Duplicates.** The same vendor, facility and invoice number, normalized by
  `normalizeInvoiceNumber` (lower case, every whitespace run removed), is
  refused on import and vendor submission under a per-number advisory lock
  (`lockInvoiceNumber`, `findInvoiceNumberCollision`, `invoice-number.ts`),
  and flagged (`duplicate_invoice`, with `Invoice.duplicateOfId`) on the
  later of two existing rows. The same total and date under a different
  number is `possible_duplicate`, unless the two invoices link to different
  POs. Void invoices are ignored by both checks.
- **Void.** `voidInvoice` (facility, `requireCanMutate`, reason audited) sets
  `status: "void"`, then re-syncs `pricing_error` alerts and recomputes
  accruals. A paid invoice cannot be voided.
- **Status** (`status.ts`): `pending` and `submitted` await review
  (`AWAITING_REVIEW_STATUSES`); `verified`, `validated` and `approved` are
  approved (`APPROVED_STATUSES`); then `paid`; `void` is terminal. Approval is
  refused while the invoice is disputed or has never been validated. Line
  flags are set by hand (`flagInvoiceLineItem`) and do not block approval.
  Approve and mark-paid with open findings other than price variance require an
  acknowledgement with a reason, recorded on the audit row
  (`acknowledgedFindings`, `acknowledgementReason`).
- **Errors.** The writing actions return `SafeResult` (root "User-facing
  failures are returned, not thrown").

## Vendor portal

Vendor invoice reads select `VENDOR_INVOICE_SELECT` and go through
`gateVendorInvoicePricing` (`vendor-rows.ts`). Contract-derived fields
(contract total, variance, off-contract and over-PO amounts, line flags,
flagged count) are returned only when the invoice is validated and every
line has a `pricingContractId` that is a contract the caller is primary on
and can see by division; otherwise they are null. Duplicate flags reach the vendor only when the earlier invoice is
visible to them. The facility's `disputeResolutionNote` is never sent to the
vendor. `vendor-division-scope-scanner.test.ts` flags a vendor-side invoice
read that uses `include`, selects pricing fields or reads validation totals
without the gate.

## Alerts

`pricing_error` alerts are synthesized from the stored findings
(`lib/alerts/invoice-pricing-alerts.ts`, `syncPricingErrorAlerts`), facility
portal only, one per invoice awaiting review, and resolve when the invoice is
approved or its dispute is resolved or rejected.

## After a validation change

Stored findings are rewritten only when an invoice is re-validated. As a
release step, after the deploy and its migrations, run
`bun scripts/revalidate-invoices.ts "<facility name>"` once per facility
against that environment's database (dry run unless `--apply`; `--help`
prints what it does). It recomputes every non-void invoice with
`persistInvoiceValidation`, writes only the ones whose stored result is
missing or stale (a second run changes nothing), syncs the facility's
`pricing_error` alerts and prints a summary. The **Re-validate invoices**
button on the Invoice Validation page (`revalidateAllInvoices`) does the same
for invoices awaiting review or never validated, 100 at a time.
