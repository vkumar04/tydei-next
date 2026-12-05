"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useCanMutate } from "@/components/shared/auth/access-context"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { formatCalendarDate, formatCurrency, formatPercent } from "@/lib/formatting"
import type { VarianceSeverity } from "@/lib/contracts/price-variance"
import {
  CONTRACT_SOURCE_LABEL,
  INVOICE_FLAG_LABEL,
  type InvoiceFlag,
  type InvoiceLineFlag,
} from "@/lib/invoices/validation"
import type {
  InvoiceValidationResult,
  ValidatedInvoiceLine,
} from "@/lib/invoices/validation-store"
import {
  invoiceStatusLabel,
  isApprovedStatus,
  isAwaitingReview,
  isDisputeOpen,
  isPaidStatus,
  isVoidStatus,
  NO_LINE_ITEMS_APPROVE_MESSAGE,
} from "@/lib/invoices/status"
import { InvoiceReasonDialog, type InvoiceReasonRequest } from "./invoice-reason-dialog"
import { DisputeDialog } from "./dispute-dialog"
import { InvoiceDisputeDialog } from "./invoice-dispute-dialog"
import {
  useApproveInvoice,
  useFlagInvoiceLineItem,
  useMarkInvoicePaid,
  useResolveInvoiceLineItem,
  useRevalidateInvoice,
  useVoidInvoice,
} from "@/hooks/use-invoices"
import { AlertTriangle, BadgeDollarSign, Ban, Check, Flag, RefreshCw } from "lucide-react"

type DisputeStatus = "none" | "disputed" | "resolved" | "rejected"

interface InvoiceValidationDetailProps {
  validation: InvoiceValidationResult
  invoice: {
    id: string
    invoiceNumber: string
    vendorName: string
    status: string
    invoiceDate: string | Date
    disputeStatus: DisputeStatus
    disputeNote: string | null
    disputeResolutionNote: string | null
    totalInvoiceCost: number
    validatedAt: string | Date | null
    openFindings: InvoiceFlag[]
  }
}

function SeverityBadge({ severity }: { severity: VarianceSeverity | null }) {
  if (severity === null) return null
  if (severity === "acceptable") {
    return (
      <Badge className="border-0 bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">
        Acceptable
      </Badge>
    )
  }
  if (severity === "warning") {
    return (
      <Badge className="border-0 bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
        Warning
      </Badge>
    )
  }
  return (
    <Badge className="border-0 bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300">
      Critical
    </Badge>
  )
}

function DisputeStatusBadge({ status }: { status: DisputeStatus }) {
  if (status === "disputed") {
    return (
      <Badge className="border-0 bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300">
        Disputed
      </Badge>
    )
  }
  if (status === "resolved") {
    return (
      <Badge className="border-0 bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">
        Dispute resolved
      </Badge>
    )
  }
  if (status === "rejected") {
    return (
      <Badge variant="outline" className="text-muted-foreground">
        Dispute rejected
      </Badge>
    )
  }
  return null
}

function flagDetail(li: ValidatedInvoiceLine, flag: InvoiceLineFlag): string {
  if (flag === "off_contract") {
    return li.vendorItemNo
      ? "Not on any contract with this vendor — no contract price to compare."
      : "No item number — cannot be matched to a contract."
  }
  if (flag === "uom_mismatch") {
    const multiple = li.uomMultiple ?? 0
    const perUnit = multiple > 0 && li.contractPrice !== null
      ? li.invoicePrice > li.contractPrice
        ? `invoice unit = ${multiple} × contract unit`
        : `contract unit = ${multiple} × invoice unit`
      : "units differ"
    const units = li.uom && li.contractUom && li.uom !== li.contractUom
      ? ` (invoice ${li.uom}, contract ${li.contractUom})`
      : ""
    return `Unit of measure differs: ${perUnit}${units}. True price variance $0.00.`
  }
  if (flag === "quantity_over_po") {
    return `Billed ${li.poExcessQuantity} more than the PO has left: ordered ${li.poQuantity ?? 0}, ${li.poRemainingQuantity ?? 0} left after invoices entered earlier and earlier lines on this invoice. ${formatCurrency(li.poExcessAmount, true)} over.`
  }
  if (flag === "ambiguous_contract") {
    return `Carried by ${li.otherContractCount} in-force contracts and no PO line or PO contract picks one. No contract price assumed — link the PO or check the price by hand.`
  }
  const amount = li.varianceAmount ?? 0
  return `${amount >= 0 ? "Over" : "Under"} contract price by ${formatCurrency(Math.abs(amount), true)}.`
}

export function InvoiceValidationDetail({
  validation,
  invoice,
}: InvoiceValidationDetailProps) {
  const router = useRouter()
  const [disputeItem, setDisputeItem] = useState<ValidatedInvoiceLine | null>(null)
  const [invoiceDisputeOpen, setInvoiceDisputeOpen] = useState(false)
  const canMutate = useCanMutate()
  const flagItem = useFlagInvoiceLineItem()
  const resolveItem = useResolveInvoiceLineItem()
  const approve = useApproveInvoice()
  const markPaid = useMarkInvoicePaid()
  const revalidate = useRevalidateInvoice()
  const voidMutation = useVoidInvoice()
  const [reasonRequest, setReasonRequest] = useState<InvoiceReasonRequest | null>(null)

  const refresh = { onSuccess: () => router.refresh() }
  const totals = validation.totals
  const disputeOpen = isDisputeOpen(invoice.disputeStatus)
  const awaiting = isAwaitingReview(invoice.status)
  const isVoid = isVoidStatus(invoice.status)
  const approveBlocker = invoice.validatedAt === null
    ? "Re-validate the invoice before approving"
    : disputeOpen
      ? "Resolve the open dispute before approving"
      : validation.lineItems.length === 0
        ? NO_LINE_ITEMS_APPROVE_MESSAGE
        : null
  const openFindings = invoice.openFindings
  const decide = (action: "approve" | "pay") => {
    if (openFindings.length > 0) {
      setReasonRequest({
        action,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        flags: openFindings,
      })
      return
    }
    if (action === "approve") approve.mutate({ invoiceId: invoice.id }, refresh)
    else markPaid.mutate({ invoiceId: invoice.id }, refresh)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="secondary">{invoiceStatusLabel(invoice.status)}</Badge>
        <Badge variant={validation.discrepancyCount > 0 ? "destructive" : "default"}>
          {validation.discrepancyCount} finding
          {validation.discrepancyCount === 1 ? "" : "s"}
        </Badge>
        <DisputeStatusBadge status={invoice.disputeStatus} />
        <span className="text-sm text-muted-foreground">
          {formatCalendarDate(invoice.invoiceDate)}
          {validation.poNumber ? ` · PO ${validation.poNumber}` : " · no PO linked"}
        </span>
        {canMutate && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!isVoid && (
              <Button
                variant="outline"
                size="sm"
                disabled={revalidate.isPending}
                onClick={() => revalidate.mutate(invoice.id, refresh)}
              >
                <RefreshCw
                  className={
                    revalidate.isPending ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"
                  }
                />
                Re-validate
              </Button>
            )}
            {awaiting && (
              <Button
                variant="outline"
                size="sm"
                disabled={approveBlocker !== null || approve.isPending}
                title={approveBlocker ?? "Approve invoice"}
                onClick={() => decide("approve")}
              >
                <Check className="mr-2 h-4 w-4" />
                Approve
              </Button>
            )}
            {isApprovedStatus(invoice.status) && !disputeOpen && (
              <Button
                variant="outline"
                size="sm"
                disabled={markPaid.isPending || invoice.validatedAt === null}
                title={invoice.validatedAt === null ? "Re-validate the invoice before marking it paid" : "Mark paid"}
                onClick={() => decide("pay")}
              >
                <BadgeDollarSign className="mr-2 h-4 w-4" />
                Mark paid
              </Button>
            )}
            {!isVoid && !isPaidStatus(invoice.status) && (
              <Button
                variant="outline"
                size="sm"
                disabled={voidMutation.isPending}
                onClick={() =>
                  setReasonRequest({
                    action: "void",
                    invoiceId: invoice.id,
                    invoiceNumber: invoice.invoiceNumber,
                    flags: [],
                  })
                }
              >
                <Ban className="mr-2 h-4 w-4" />
                Void
              </Button>
            )}
            {!isVoid && (
              <Button
                variant={disputeOpen ? "outline" : "destructive"}
                size="sm"
                onClick={() => setInvoiceDisputeOpen(true)}
              >
                <Flag className="mr-2 h-4 w-4" />
                {disputeOpen ? "Resolve Dispute" : "Flag as Disputed"}
              </Button>
            )}
          </div>
        )}
      </div>

      {awaiting && approveBlocker && (
        <p className="text-sm text-muted-foreground">{approveBlocker}.</p>
      )}

      {invoice.validatedAt === null && !isVoid && (
        <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/30">
          <CardContent className="p-4 text-sm">
            These results have not been saved yet, so the invoice list shows
            this invoice as not validated. Choose Re-validate to save them.
          </CardContent>
        </Card>
      )}

      {validation.savedResultStale && !isVoid && (
        <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/30">
          <CardContent className="p-4 text-sm">
            Contract pricing, the purchase order or an earlier invoice changed
            after this invoice was last validated. The invoice list still shows
            the saved result; choose Re-validate to update it.
          </CardContent>
        </Card>
      )}

      {validation.duplicateOf && (
        <Card className="border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/30">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <p>
              {validation.duplicateOf.kind === "duplicate_invoice"
                ? "Duplicate invoice: this vendor's invoice number was already entered as "
                : "Possible duplicate: same vendor, total and invoice date as "}
              <Link
                href={`/dashboard/invoice-validation/${validation.duplicateOf.invoiceId}`}
                className="font-medium underline"
              >
                {validation.duplicateOf.invoiceNumber}
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      )}

      {validation.totalMismatch !== null && validation.statedTotal !== null && (
        <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/30">
          <CardContent className="flex items-start gap-2 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p>
              Total mismatch: the invoice states{" "}
              {formatCurrency(validation.statedTotal, true)} but its lines, tax,
              shipping and discount add up to{" "}
              {formatCurrency(validation.computedTotal, true)} (difference{" "}
              {formatCurrency(validation.totalMismatch, true)}).
            </p>
          </CardContent>
        </Card>
      )}

      {disputeOpen && invoice.disputeNote && (
        <Card className="border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/30">
          <CardContent className="p-4 space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-red-700 dark:text-red-300">
              Dispute note
            </p>
            <p className="text-sm whitespace-pre-wrap">{invoice.disputeNote}</p>
          </CardContent>
        </Card>
      )}

      {!disputeOpen && (invoice.disputeNote || invoice.disputeResolutionNote) && (
        <Card>
          <CardContent className="p-4 space-y-2">
            {invoice.disputeNote && (
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Dispute note
                </p>
                <p className="text-sm whitespace-pre-wrap">{invoice.disputeNote}</p>
              </div>
            )}
            {invoice.disputeResolutionNote && (
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Resolution note (facility only)
                </p>
                <p className="text-sm whitespace-pre-wrap">{invoice.disputeResolutionNote}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground">Invoiced lines</p>
            <p className="text-xl font-bold tracking-tight">
              {formatCurrency(totals.lineTotal, true)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground">Contract total</p>
            <p className="text-xl font-bold tracking-tight">
              {totals.contractTotal !== null
                ? formatCurrency(totals.contractTotal, true)
                : "—"}
            </p>
            <p className="text-xs text-muted-foreground">contract-priced lines only</p>
          </CardContent>
        </Card>
        <Card
          className={
            totals.priceVariance > 0.01 ? "border-red-200 dark:border-red-900" : undefined
          }
        >
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground">Price variance</p>
            <p
              className={
                totals.priceVariance > 0.01
                  ? "text-xl font-bold text-red-600 dark:text-red-400"
                  : totals.priceVariance < -0.01
                    ? "text-xl font-bold text-green-600 dark:text-green-400"
                    : "text-xl font-bold"
              }
            >
              {totals.priceVariance > 0 ? "+" : ""}
              {formatCurrency(totals.priceVariance, true)}
            </p>
            <p className="text-xs text-muted-foreground">
              {totals.priceVariance > 0.01
                ? "over contract price"
                : totals.priceVariance < -0.01
                  ? "under contract price"
                  : "at contract price"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground">Off-contract</p>
            <p className="text-xl font-bold tracking-tight">
              {formatCurrency(totals.offContractAmount, true)}
            </p>
            <p className="text-xs text-muted-foreground">no contract price</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-xs text-muted-foreground">Over PO quantity</p>
            <p className="text-xl font-bold tracking-tight">
              {formatCurrency(totals.overPoAmount, true)}
            </p>
            <p className="text-xs text-muted-foreground">
              {validation.poNumber ? `vs PO ${validation.poNumber}` : "no PO linked"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Line Item Validation</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Description</TableHead>
                <TableHead>Item #</TableHead>
                <TableHead>Qty</TableHead>
                <TableHead>UoM</TableHead>
                <TableHead>Invoice Price</TableHead>
                <TableHead>Contract Price</TableHead>
                <TableHead>Variance</TableHead>
                <TableHead>Findings</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {validation.lineItems.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="h-24 text-center text-muted-foreground"
                  >
                    No line items on this invoice — nothing to validate.
                  </TableCell>
                </TableRow>
              ) : (
                validation.lineItems.map((li) => (
                  <TableRow
                    key={li.lineItemId}
                    data-item-no={li.vendorItemNo ?? ""}
                    className={li.hasDiscrepancy ? "bg-destructive/5" : ""}
                  >
                    <TableCell className="max-w-[220px]">
                      <span className="block truncate">{li.inventoryDescription}</span>
                    </TableCell>
                    <TableCell>{li.vendorItemNo ?? "-"}</TableCell>
                    <TableCell>{li.invoiceQuantity}</TableCell>
                    <TableCell>{li.uom ?? "-"}</TableCell>
                    <TableCell>{formatCurrency(li.invoicePrice, true)}</TableCell>
                    <TableCell>
                      {li.contractPrice !== null ? (
                        <div className="space-y-0.5">
                          <span>{formatCurrency(li.contractPrice, true)}</span>
                          <p
                            className="max-w-[200px] truncate text-xs text-muted-foreground"
                            title={`${li.contractName ?? ""}${li.contractSource ? ` — ${CONTRACT_SOURCE_LABEL[li.contractSource]}` : ""}`}
                          >
                            {li.contractName}
                          </p>
                          {li.contractSource && li.otherContractCount > 0 && (
                            <p className="text-xs text-muted-foreground">
                              {CONTRACT_SOURCE_LABEL[li.contractSource]} · also on{" "}
                              {li.otherContractCount} other contract
                              {li.otherContractCount === 1 ? "" : "s"}
                            </p>
                          )}
                        </div>
                      ) : li.flags.includes("ambiguous_contract") ? (
                        <span className="text-muted-foreground">
                          Ambiguous ({li.otherContractCount} contracts)
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Off-contract</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {li.variancePercent !== null ? (
                        <div className="space-y-1">
                          <span
                            className={
                              li.severity !== null && li.severity !== "acceptable"
                                ? "font-medium text-destructive"
                                : ""
                            }
                          >
                            {li.variancePercent > 0 ? "+" : ""}
                            {formatPercent(li.variancePercent)}
                          </span>
                          <div>
                            <SeverityBadge severity={li.severity} />
                          </div>
                        </div>
                      ) : li.flags.includes("uom_mismatch") ? (
                        <span>{formatCurrency(0, true)}</span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[260px]">
                      {li.flags.length === 0 ? (
                        <span className="text-muted-foreground">None</span>
                      ) : (
                        <div className="space-y-1">
                          {li.flags.map((flag) => (
                            <div key={flag} data-flag={flag}>
                              <Badge
                                variant="outline"
                                className="border-amber-300 text-amber-800 dark:border-amber-700 dark:text-amber-200"
                              >
                                {INVOICE_FLAG_LABEL[flag]}
                              </Badge>
                              <p className="text-xs text-muted-foreground whitespace-normal">
                                {flagDetail(li, flag)}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {li.isFlagged ? (
                        <div className="space-y-1">
                          <Badge variant="destructive">Flagged</Badge>
                          {li.notes && (
                            <p
                              className="max-w-[200px] text-xs text-muted-foreground whitespace-pre-wrap"
                              title={li.notes}
                            >
                              {li.notes}
                            </p>
                          )}
                        </div>
                      ) : li.hasDiscrepancy ? (
                        <AlertTriangle className="size-4 text-amber-500" />
                      ) : (
                        <Check className="size-4 text-emerald-500" />
                      )}
                    </TableCell>
                    <TableCell>
                      {!canMutate || isVoid ? null : li.isFlagged ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={resolveItem.isPending}
                          onClick={() => resolveItem.mutate(li.lineItemId, refresh)}
                        >
                          Resolve
                        </Button>
                      ) : li.hasDiscrepancy ? (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setDisputeItem(li)}
                        >
                          Flag
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {disputeItem && (
        <DisputeDialog
          open={!!disputeItem}
          onOpenChange={(open) => {
            if (!open) setDisputeItem(null)
          }}
          itemDescription={disputeItem.inventoryDescription}
          onSubmit={(notes) => {
            flagItem.mutate({ lineItemId: disputeItem.lineItemId, notes }, refresh)
            setDisputeItem(null)
          }}
        />
      )}

      <InvoiceReasonDialog
        request={reasonRequest}
        pending={approve.isPending || markPaid.isPending || voidMutation.isPending}
        onCancel={() => setReasonRequest(null)}
        onConfirm={(request, reason) => {
          setReasonRequest(null)
          if (request.action === "void") {
            voidMutation.mutate({ invoiceId: request.invoiceId, reason }, refresh)
          } else if (request.action === "approve") {
            approve.mutate({ invoiceId: request.invoiceId, acknowledgement: { reason } }, refresh)
          } else {
            markPaid.mutate({ invoiceId: request.invoiceId, acknowledgement: { reason } }, refresh)
          }
        }}
      />

      <InvoiceDisputeDialog
        open={invoiceDisputeOpen}
        onOpenChange={setInvoiceDisputeOpen}
        invoiceId={invoice.id}
        invoiceNumber={invoice.invoiceNumber}
        vendorName={invoice.vendorName}
        currentStatus={invoice.disputeStatus}
        existingNote={invoice.disputeNote}
        onCompleted={() => router.refresh()}
      />
    </div>
  )
}
