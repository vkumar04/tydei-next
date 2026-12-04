"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useCanMutate } from "@/components/shared/auth/access-context"
import {
  useApproveInvoice,
  useInvoiceSummary,
  useInvoices,
  useMarkInvoicePaid,
  useRevalidateAllInvoices,
} from "@/hooks/use-invoices"
import { toast } from "sonner"
import { toCSV, buildReportFilename } from "@/lib/reports/csv-export"
import {
  formatExportDate,
  formatExportDollars,
  formatExportPercent,
} from "@/lib/reports/export-formatters"
import { INVOICE_FLAG_LABEL, type InvoiceFlag } from "@/lib/invoices/validation"
import {
  invoiceStatusLabel,
  isApprovedStatus,
  isAwaitingReview,
  isDisputeOpen,
  isPaidStatus,
} from "@/lib/invoices/status"
import {
  InvoiceValidationHero,
  type InvoiceValidationHeroStats,
} from "./invoice-validation-hero"
import { InvoiceValidationControlBar } from "./invoice-validation-control-bar"
import {
  InvoiceDiscrepancyTable,
  type InvoiceRow,
} from "./invoice-discrepancy-table"
import { InvoiceReasonDialog, type InvoiceReasonRequest } from "./invoice-reason-dialog"
import { findingsNeedingAcknowledgement } from "@/lib/invoices/findings"
import dynamic from "next/dynamic"

const InvoiceImportDialog = dynamic(
  () => import("./invoice-import-dialog").then((m) => m.InvoiceImportDialog),
  { ssr: false },
)

const InvoiceDisputeDialog = dynamic(
  () => import("./invoice-dispute-dialog").then((m) => m.InvoiceDisputeDialog),
  { ssr: false },
)

interface Vendor {
  id: string
  name: string
}

interface InvoiceValidationClientProps {
  facilityId: string
  vendors: Vendor[]
}

type TabValue = "awaiting" | "flagged" | "approved" | "disputed" | "all"

const PAGE_SIZE = 200

const EMPTY_STATS: InvoiceValidationHeroStats = {
  totalInvoices: 0,
  awaitingReview: 0,
  awaitingWithFindings: 0,
  flaggedVariance: 0,
  flaggedVariancePercent: 0,
  recovered: 0,
}

export function InvoiceValidationClient({
  facilityId,
  vendors,
}: InvoiceValidationClientProps) {
  const [importOpen, setImportOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [vendorFilter, setVendorFilter] = useState("all")
  const [disputeFilter, setDisputeFilter] = useState<"all" | "disputed">("all")
  const [activeTab, setActiveTab] = useState<TabValue>("awaiting")
  const [disputeDialogInvoice, setDisputeDialogInvoice] =
    useState<InvoiceRow | null>(null)
  const canMutate = useCanMutate()

  const { data: summary, isLoading: summaryLoading } =
    useInvoiceSummary(facilityId)

  const { data, isLoading: tableLoading } = useInvoices(facilityId, {
    facilityId,
    vendorId: vendorFilter === "all" ? undefined : vendorFilter,
    pageSize: PAGE_SIZE,
  })

  const invoices = useMemo(
    () => (data?.invoices ?? []) as InvoiceRow[],
    [data],
  )
  const totalMatching = data?.total ?? invoices.length

  const searchFiltered = useMemo(() => {
    return invoices.filter((inv) => {
      const q = searchQuery.toLowerCase()
      const matchesSearch =
        !q ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.vendor.name.toLowerCase().includes(q)
      const matchesDispute =
        disputeFilter === "all" || isDisputeOpen(inv.disputeStatus)
      return matchesSearch && matchesDispute
    })
  }, [invoices, searchQuery, disputeFilter])

  const awaitingInvoices = searchFiltered.filter((i) => isAwaitingReview(i.status))
  const flaggedInvoices = searchFiltered.filter((i) => i.hasFindings)
  const approvedInvoices = searchFiltered.filter(
    (i) => isApprovedStatus(i.status) || isPaidStatus(i.status),
  )
  const disputedInvoices = searchFiltered.filter(
    (i) => isDisputeOpen(i.disputeStatus) || i.status === "disputed",
  )

  const heroStats: InvoiceValidationHeroStats = summary ?? EMPTY_STATS
  const notValidated = summary?.notValidated ?? 0

  const approveInvoice = useApproveInvoice()
  const markPaid = useMarkInvoicePaid()
  const revalidateAll = useRevalidateAllInvoices()
  const [reasonRequest, setReasonRequest] = useState<InvoiceReasonRequest | null>(null)
  const decide = (action: "approve" | "pay", row: InvoiceRow) => {
    const flags = findingsNeedingAcknowledgement(row.flags)
    if (flags.length > 0) {
      setReasonRequest({ action, invoiceId: row.id, invoiceNumber: row.invoiceNumber, flags })
      return
    }
    if (action === "approve") approveInvoice.mutate({ invoiceId: row.id })
    else markPaid.mutate({ invoiceId: row.id })
  }

  const handleExport = () => {
    if (searchFiltered.length === 0) {
      toast.info("No invoices to export.")
      return
    }
    const csv = toCSV({
      columns: [
        { key: "invoiceNumber", label: "Invoice #" },
        {
          key: "vendor",
          label: "Vendor",
          format: (v) => (v as { name: string } | null)?.name ?? "",
        },
        {
          key: "invoiceDate",
          label: "Invoice Date",
          format: (v) => {
            if (!v) return ""
            const d = v instanceof Date ? v : new Date(v as string)
            return formatExportDate(d)
          },
        },
        {
          key: "totalInvoiceCost",
          label: "Invoiced Amount",
          format: (v) => {
            if (v == null) return ""
            const n = typeof v === "number" ? v : Number(v)
            return Number.isFinite(n) ? formatExportDollars(n) : ""
          },
        },
        {
          key: "totalContractCost",
          label: "Contract Amount",
          format: (v, row) =>
            v == null || !row.validated ? "" : formatExportDollars(v as number),
        },
        {
          key: "variance",
          label: "Price Variance",
          format: (v, row) =>
            row.validated && row.totalContractCost !== null
              ? formatExportDollars(v as number)
              : "",
        },
        {
          key: "variancePercent",
          label: "Price Variance %",
          format: (v, row) =>
            row.validated && row.totalContractCost !== null
              ? formatExportPercent(v as number)
              : "",
        },
        {
          key: "offContractAmount",
          label: "Off-Contract Amount",
          format: (v, row) => (row.validated ? formatExportDollars(v as number) : ""),
        },
        {
          key: "overPoAmount",
          label: "Over PO Amount",
          format: (v, row) => (row.validated ? formatExportDollars(v as number) : ""),
        },
        {
          key: "flags",
          label: "Findings",
          format: (v, row) =>
            row.validated
              ? (v as InvoiceFlag[]).map((f) => INVOICE_FLAG_LABEL[f]).join("; ")
              : "Not validated",
        },
        {
          key: "status",
          label: "Status",
          format: (v) => invoiceStatusLabel(String(v ?? "")),
        },
        {
          key: "disputeStatus",
          label: "Dispute Status",
          format: (v) => (v as string | undefined) ?? "none",
        },
        {
          key: "lineItemCount",
          label: "Line Items",
          format: (v) => String(v ?? 0),
        },
        {
          key: "flaggedCount",
          label: "Flagged Items",
          format: (v) => String(v ?? 0),
        },
      ],
      rows: searchFiltered,
    })
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = buildReportFilename("Invoice Validation")
    a.click()
    URL.revokeObjectURL(url)
  }

  const renderTable = (rows: InvoiceRow[], emptyMessage: string) => (
    <InvoiceDiscrepancyTable
      rows={rows}
      loading={tableLoading}
      onDispute={setDisputeDialogInvoice}
      onApprove={(row) => decide("approve", row)}
      onMarkPaid={(row) => decide("pay", row)}
      emptyMessage={emptyMessage}
    />
  )

  return (
    <div className="space-y-6">
      <InvoiceValidationHero stats={heroStats} loading={summaryLoading} />

      {notValidated > 0 && (
        <div
          data-testid="invoices-not-validated"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {notValidated} invoice{notValidated === 1 ? " has" : "s have"} not
            been validated against contract pricing and purchase orders.
          </span>
          {canMutate && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto gap-2"
              disabled={revalidateAll.isPending}
              onClick={() => revalidateAll.mutate()}
            >
              <RefreshCw
                className={
                  revalidateAll.isPending ? "h-4 w-4 animate-spin" : "h-4 w-4"
                }
              />
              Re-validate invoices
            </Button>
          )}
        </div>
      )}

      <InvoiceValidationControlBar
        vendors={vendors}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        vendorFilter={vendorFilter}
        onVendorFilterChange={setVendorFilter}
        disputeFilter={disputeFilter}
        onDisputeFilterChange={setDisputeFilter}
        onImportClick={() => setImportOpen(true)}
        onExportClick={handleExport}
        exportDisabled={tableLoading || searchFiltered.length === 0}
      />

      {totalMatching > invoices.length && (
        <p className="text-sm text-muted-foreground">
          Showing the {invoices.length} most recent of {totalMatching} invoices.
          The summary cards cover all of them; narrow the list with the vendor
          filter.
        </p>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as TabValue)}
      >
        <TabsList>
          <TabsTrigger value="awaiting">
            Awaiting Review ({awaitingInvoices.length})
          </TabsTrigger>
          <TabsTrigger value="flagged">
            Flagged Variances ({flaggedInvoices.length})
          </TabsTrigger>
          <TabsTrigger value="approved">
            Approved ({approvedInvoices.length})
          </TabsTrigger>
          <TabsTrigger value="disputed">
            Disputed ({disputedInvoices.length})
          </TabsTrigger>
          <TabsTrigger value="all">All ({searchFiltered.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="awaiting" className="mt-4">
          {renderTable(awaitingInvoices, "No invoices awaiting review.")}
        </TabsContent>
        <TabsContent value="flagged" className="mt-4">
          {renderTable(flaggedInvoices, "No invoices with validation findings.")}
        </TabsContent>
        <TabsContent value="approved" className="mt-4">
          {renderTable(approvedInvoices, "No approved invoices.")}
        </TabsContent>
        <TabsContent value="disputed" className="mt-4">
          {renderTable(disputedInvoices, "No disputed invoices.")}
        </TabsContent>
        <TabsContent value="all" className="mt-4">
          {renderTable(searchFiltered, "No invoices found.")}
        </TabsContent>
      </Tabs>

      {disputeDialogInvoice && (
        <InvoiceDisputeDialog
          open={!!disputeDialogInvoice}
          onOpenChange={(open) => {
            if (!open) setDisputeDialogInvoice(null)
          }}
          invoiceId={disputeDialogInvoice.id}
          invoiceNumber={disputeDialogInvoice.invoiceNumber}
          vendorName={disputeDialogInvoice.vendor.name}
          currentStatus={disputeDialogInvoice.disputeStatus ?? "none"}
          existingNote={disputeDialogInvoice.disputeNote ?? null}
        />
      )}

      <InvoiceReasonDialog
        request={reasonRequest}
        pending={approveInvoice.isPending || markPaid.isPending}
        onCancel={() => setReasonRequest(null)}
        onConfirm={(request, reason) => {
          setReasonRequest(null)
          const input = { invoiceId: request.invoiceId, acknowledgement: { reason } }
          if (request.action === "approve") approveInvoice.mutate(input)
          else markPaid.mutate(input)
        }}
      />

      <InvoiceImportDialog
        facilityId={facilityId}
        vendors={vendors}
        open={importOpen}
        onOpenChange={setImportOpen}
        onComplete={() => {}}
      />
    </div>
  )
}
