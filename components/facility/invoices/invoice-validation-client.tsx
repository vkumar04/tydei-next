"use client"

import { useMemo, useState } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  useApproveInvoice,
  useInvoiceSummary,
  useInvoices,
} from "@/hooks/use-invoices"
import { toast } from "sonner"
import { toCSV, buildReportFilename } from "@/lib/reports/csv-export"
import {
  formatExportDate,
  formatExportDollars,
  formatExportPercent,
} from "@/lib/reports/export-formatters"
import { InvoiceDetailsDialog } from "./invoice-details-dialog"
import {
  InvoiceValidationHero,
  type InvoiceValidationHeroStats,
} from "./invoice-validation-hero"
import { InvoiceValidationControlBar } from "./invoice-validation-control-bar"
import {
  InvoiceDiscrepancyTable,
  type InvoiceRow,
} from "./invoice-discrepancy-table"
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

export function InvoiceValidationClient({
  facilityId,
  vendors,
}: InvoiceValidationClientProps) {
  const [importOpen, setImportOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [vendorFilter, setVendorFilter] = useState("all")
  const [disputeFilter, setDisputeFilter] = useState<"all" | "disputed">("all")
  const [activeTab, setActiveTab] = useState<TabValue>("awaiting")
  const [selectedInvoices, setSelectedInvoices] = useState<string[]>([])
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false)
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRow | null>(
    null,
  )
  const [disputeDialogInvoice, setDisputeDialogInvoice] =
    useState<InvoiceRow | null>(null)

  const { data: summary, isLoading: summaryLoading } =
    useInvoiceSummary(facilityId)

  const { data, isLoading: tableLoading } = useInvoices(facilityId, {
    facilityId,
    vendorId: vendorFilter === "all" ? undefined : vendorFilter,
    pageSize: 200,
  })

  const invoices = useMemo(
    () => (data?.invoices ?? []) as InvoiceRow[],
    [data],
  )

  const variancePercent = summary?.variancePercent ?? 0

  const searchFiltered = useMemo(() => {
    return invoices.filter((inv) => {
      const q = searchQuery.toLowerCase()
      const matchesSearch =
        !q ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.vendor.name.toLowerCase().includes(q)
      const matchesDispute =
        disputeFilter === "all" || inv.disputeStatus === "disputed"
      return matchesSearch && matchesDispute
    })
  }, [invoices, searchQuery, disputeFilter])

  const awaitingInvoices = useMemo(
    () => searchFiltered.filter((i) => i.status === "pending"),
    [searchFiltered],
  )
  const flaggedInvoices = useMemo(
    () => searchFiltered.filter((i) => Math.abs(i.variance) > 0.01),
    [searchFiltered],
  )
  const approvedInvoices = useMemo(
    () =>
      searchFiltered.filter(
        (i) => i.status === "verified" || i.status === "validated",
      ),
    [searchFiltered],
  )
  const disputedInvoices = useMemo(
    () =>
      searchFiltered.filter(
        (i) => i.disputeStatus === "disputed" || i.status === "disputed",
      ),
    [searchFiltered],
  )

  const heroStats = useMemo<InvoiceValidationHeroStats>(() => {
    const flaggedVariance = invoices.reduce(
      (sum, inv) => (inv.variance > 0 ? sum + inv.variance : sum),
      0,
    )
    const recovered = invoices.reduce(
      (sum, inv) =>
        inv.disputeStatus === "resolved" && inv.variance > 0
          ? sum + inv.variance
          : sum,
      0,
    )
    return {
      totalInvoices: invoices.length,
      awaitingReview: invoices.filter((i) => i.status === "pending").length,
      flaggedVariance,
      recovered,
      variancePercent,
    }
  }, [invoices, variancePercent])

  const toggleSelectInvoice = (id: string) => {
    setSelectedInvoices((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    )
  }

  const handleViewDetails = (invoice: InvoiceRow) => {
    setSelectedInvoice(invoice)
    setDetailsDialogOpen(true)
  }

  const handleDisputeInvoice = (invoice: InvoiceRow) => {
    setDisputeDialogInvoice(invoice)
  }

  const approveInvoice = useApproveInvoice()
  const handleApproveInvoice = (invoiceId: string) => {
    approveInvoice.mutate(invoiceId)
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
          format: (v) => (v == null ? "" : formatExportDollars(v as number)),
        },
        {
          key: "variance",
          label: "Variance",
          format: (v) => formatExportDollars(v as number),
        },
        {
          key: "variancePercent",
          label: "Variance %",
          format: (v) => formatExportPercent(v as number),
        },
        { key: "status", label: "Status" },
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

  const handleToggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedInvoices(awaitingInvoices.map((i) => i.id))
    } else {
      setSelectedInvoices([])
    }
  }

  const renderTable = (
    rows: InvoiceRow[],
    opts: { selectable?: boolean; emptyMessage?: string } = {},
  ) => (
    <InvoiceDiscrepancyTable
      rows={rows}
      loading={tableLoading}
      selectable={opts.selectable ?? false}
      selectedIds={selectedInvoices}
      onToggleSelect={toggleSelectInvoice}
      onToggleSelectAll={handleToggleSelectAll}
      selectableRows={awaitingInvoices}
      onViewDetails={handleViewDetails}
      onDispute={handleDisputeInvoice}
      onApprove={handleApproveInvoice}
      emptyMessage={opts.emptyMessage}
    />
  )

  return (
    <div className="space-y-6">
      <InvoiceValidationHero stats={heroStats} loading={summaryLoading} />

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
          {renderTable(awaitingInvoices, {
            selectable: true,
            emptyMessage: "No invoices awaiting review.",
          })}
        </TabsContent>
        <TabsContent value="flagged" className="mt-4">
          {renderTable(flaggedInvoices, {
            emptyMessage: "No flagged variances.",
          })}
        </TabsContent>
        <TabsContent value="approved" className="mt-4">
          {renderTable(approvedInvoices, {
            emptyMessage: "No approved invoices.",
          })}
        </TabsContent>
        <TabsContent value="disputed" className="mt-4">
          {renderTable(disputedInvoices, {
            emptyMessage: "No disputed invoices.",
          })}
        </TabsContent>
        <TabsContent value="all" className="mt-4">
          {renderTable(searchFiltered, {
            emptyMessage: "No invoices found.",
          })}
        </TabsContent>
      </Tabs>

      <InvoiceDetailsDialog
        open={detailsDialogOpen}
        onOpenChange={setDetailsDialogOpen}
        invoice={selectedInvoice}
        onApprove={handleApproveInvoice}
        onDispute={handleDisputeInvoice}
      />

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
