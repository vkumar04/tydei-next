"use client"

import Link from "next/link"
import { placeholderKeys } from "@/lib/utils/keyed-list"
import { BadgeDollarSign, Check, Eye, FileText, Flag } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useCanMutate } from "@/components/shared/auth/access-context"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatCalendarDate, formatCurrency } from "@/lib/formatting"
import { INVOICE_FLAG_LABEL, type InvoiceFlag } from "@/lib/invoices/validation"
import { VARIANCE_DISPLAY_TOLERANCE } from "@/lib/invoices/list-row"
import {
  invoiceStatusLabel,
  isApprovedStatus,
  isAwaitingReview,
  isDisputeOpen,
} from "@/lib/invoices/status"

type DisputeStatus = "none" | "disputed" | "resolved" | "rejected"

export type InvoiceRow = {
  id: string
  invoiceNumber: string
  vendor: { name: string }
  purchaseOrder?: { id: string; poNumber: string } | null
  invoiceDate: Date | string
  totalInvoiceCost: number | string | null
  totalContractCost: number | null
  variance: number
  variancePercent: number
  status: string
  flaggedCount: number
  lineItemCount: number
  validated: boolean
  hasFindings: boolean
  flags: InvoiceFlag[]
  offContractAmount: number
  overPoAmount: number
  disputeStatus?: DisputeStatus
  disputeNote?: string | null
}

const statusColors: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  submitted:
    "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300",
  pending:
    "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300",
  verified:
    "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300",
  validated:
    "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300",
  approved:
    "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300",
  paid: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300",
  disputed: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300",
  void: "bg-muted text-muted-foreground line-through",
}

export interface InvoiceDiscrepancyTableProps {
  rows: InvoiceRow[]
  loading: boolean
  onDispute: (invoice: InvoiceRow) => void
  onApprove: (invoice: InvoiceRow) => void
  onMarkPaid: (invoice: InvoiceRow) => void
  emptyMessage?: string
}

export function invoiceDetailHref(invoiceId: string): string {
  return `/dashboard/invoice-validation/${invoiceId}`
}

function flagDetail(invoice: InvoiceRow, flag: InvoiceFlag): string {
  if (flag === "off_contract" && invoice.offContractAmount !== 0) {
    return `${INVOICE_FLAG_LABEL[flag]} ${formatCurrency(invoice.offContractAmount, true)}`
  }
  if (flag === "quantity_over_po" && invoice.overPoAmount !== 0) {
    return `${INVOICE_FLAG_LABEL[flag]} ${formatCurrency(invoice.overPoAmount, true)}`
  }
  return INVOICE_FLAG_LABEL[flag]
}

function VarianceCell({ invoice }: { invoice: InvoiceRow }) {
  if (!invoice.validated) {
    return (
      <span className="text-amber-600 dark:text-amber-400">Not validated</span>
    )
  }
  if (invoice.lineItemCount === 0) {
    return <span className="text-muted-foreground">No line items</span>
  }
  const shownFlags = invoice.flags.filter((f) => f !== "price_variance")
  const over = invoice.variance > VARIANCE_DISPLAY_TOLERANCE
  const under = invoice.variance < -VARIANCE_DISPLAY_TOLERANCE
  return (
    <div className="flex flex-col items-end gap-1">
      {over ? (
        <div className="flex items-center justify-end gap-2">
          <span className="font-medium text-red-600 dark:text-red-400">
            +{formatCurrency(invoice.variance, true)}
          </span>
          <Badge variant="outline" className="text-xs">
            +{invoice.variancePercent.toFixed(1)}%
          </Badge>
        </div>
      ) : under ? (
        <div className="flex items-center justify-end gap-2">
          <span className="font-medium text-green-600 dark:text-green-400">
            {formatCurrency(invoice.variance, true)}
          </span>
          <Badge variant="outline" className="text-xs">
            {invoice.variancePercent.toFixed(1)}%
          </Badge>
        </div>
      ) : shownFlags.length === 0 && invoice.totalContractCost !== null ? (
        <span className="text-green-600 dark:text-green-400">Match</span>
      ) : null}
      {shownFlags.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1">
          {shownFlags.map((flag) => (
            <Badge
              key={flag}
              variant="outline"
              className="border-amber-300 text-xs text-amber-800 dark:border-amber-700 dark:text-amber-200"
            >
              {flagDetail(invoice, flag)}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

export function InvoiceDiscrepancyTable({
  rows,
  loading,
  onDispute,
  onApprove,
  onMarkPaid,
  emptyMessage = "No invoices found.",
}: InvoiceDiscrepancyTableProps) {
  const colCount = 8
  const canMutate = useCanMutate()

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead>Vendor</TableHead>
            <TableHead>Date</TableHead>
            <TableHead className="text-right">Invoiced</TableHead>
            <TableHead className="text-right">Contract</TableHead>
            <TableHead className="text-right">Variance</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            placeholderKeys(5).map((k) => (
              <TableRow key={k}>
                {placeholderKeys(colCount, "col").map((colKey) => (
                  <TableCell key={colKey}>
                    <Skeleton className="h-4 w-full" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : rows.length > 0 ? (
            rows.map((invoice) => {
              const disputeOpen = isDisputeOpen(invoice.disputeStatus)
              const approvable =
                isAwaitingReview(invoice.status) &&
                invoice.validated &&
                !disputeOpen &&
                invoice.flaggedCount === 0
              return (
                <TableRow key={invoice.id} data-invoice-number={invoice.invoiceNumber}>
                  <TableCell>
                    <Link
                      href={invoiceDetailHref(invoice.id)}
                      className="flex items-center gap-2 hover:underline"
                    >
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">{invoice.invoiceNumber}</span>
                    </Link>
                    {invoice.purchaseOrder && (
                      <span className="ml-6 text-xs text-muted-foreground">
                        PO {invoice.purchaseOrder.poNumber}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{invoice.vendor.name}</TableCell>
                  <TableCell>{formatCalendarDate(invoice.invoiceDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(Number(invoice.totalInvoiceCost ?? 0), true)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {invoice.totalContractCost !== null ? (
                      formatCurrency(invoice.totalContractCost, true)
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <VarianceCell invoice={invoice} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge
                        className={
                          statusColors[invoice.status] ??
                          "bg-muted text-muted-foreground"
                        }
                      >
                        {invoiceStatusLabel(invoice.status)}
                      </Badge>
                      {disputeOpen && (
                        <Badge className="bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300">
                          Disputed
                        </Badge>
                      )}
                      {invoice.flaggedCount > 0 && (
                        <Badge variant="outline" className="text-xs">
                          {invoice.flaggedCount} flagged
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="ghost" size="sm" asChild>
                        <Link
                          href={invoiceDetailHref(invoice.id)}
                          title="View invoice"
                          aria-label={`View invoice ${invoice.invoiceNumber}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                      </Button>
                      {canMutate && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title={disputeOpen ? "Resolve dispute" : "Flag as disputed"}
                          aria-label={
                            disputeOpen
                              ? `Resolve dispute on ${invoice.invoiceNumber}`
                              : `Dispute invoice ${invoice.invoiceNumber}`
                          }
                          onClick={() => onDispute(invoice)}
                        >
                          <Flag
                            className={
                              disputeOpen
                                ? "h-4 w-4 text-red-600 dark:text-red-400"
                                : "h-4 w-4"
                            }
                          />
                        </Button>
                      )}
                      {canMutate && approvable && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Approve invoice"
                          aria-label={`Approve invoice ${invoice.invoiceNumber}`}
                          onClick={() => onApprove(invoice)}
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                      )}
                      {canMutate && isApprovedStatus(invoice.status) && invoice.validated && !disputeOpen && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Mark paid"
                          aria-label={`Mark invoice ${invoice.invoiceNumber} paid`}
                          onClick={() => onMarkPaid(invoice)}
                        >
                          <BadgeDollarSign className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              )
            })
          ) : (
            <TableRow>
              <TableCell
                colSpan={colCount}
                className="h-24 text-center text-muted-foreground"
              >
                {emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  )
}
