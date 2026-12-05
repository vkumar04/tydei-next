"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useMutation } from "@tanstack/react-query"
import { Download } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  exportStripeInvoices,
  type StripeInvoiceExport,
} from "@/lib/actions/admin/billing"
import { toCSV, buildReportFilename } from "@/lib/reports/csv-export"
import {
  formatExportDate,
  formatExportDollars,
} from "@/lib/reports/export-formatters"

export function BillingExportButton() {
  const exportMut = useMutation({
    mutationFn: () => exportStripeInvoices(),
    onSuccess: (data) => downloadInvoices(data),
    onError: (err: Error) => {
      toast.error(`Could not export invoices: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  return (
    <Button
      className="gap-2"
      onClick={() => exportMut.mutate()}
      disabled={exportMut.isPending}
    >
      <Download className="h-4 w-4" />
      {exportMut.isPending ? "Exporting..." : "Export Report"}
    </Button>
  )
}

function downloadInvoices({ invoices, truncated, cap }: StripeInvoiceExport) {
  if (invoices.length === 0) {
    toast.info("No invoices to export.")
    return
  }
  const exportRows: Record<string, unknown>[] = invoices.map((inv) => ({
    id: inv.id,
    customerName: inv.customerName ?? "",
    customerEmail: inv.customerEmail ?? "",
    date: inv.date,
    period: inv.period ?? "",
    amount: inv.amount,
    status: inv.status,
  }))
  const csv = toCSV({
    columns: [
      { key: "id", label: "Invoice ID" },
      { key: "customerName", label: "Customer" },
      { key: "customerEmail", label: "Customer Email" },
      {
        key: "date",
        label: "Date",
        format: (v) => {
          if (!v) return ""
          const d = new Date(v as string)
          return Number.isNaN(d.getTime()) ? "" : formatExportDate(d)
        },
      },
      { key: "period", label: "Period" },
      {
        key: "amount",
        label: "Amount",
        format: (v) => formatExportDollars(v as number),
      },
      { key: "status", label: "Status" },
    ],
    rows: exportRows,
  })
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = buildReportFilename("Admin Billing Invoices")
  a.click()
  URL.revokeObjectURL(url)
  if (truncated) {
    toast.warning(
      `Exported the newest ${cap.toLocaleString()} invoices; older invoices were not included.`,
    )
  }
}
