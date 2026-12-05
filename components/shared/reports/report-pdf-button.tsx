"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { Download, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"

export type ReportPdfType =
  | "usage"
  | "service"
  | "capital"
  | "tie_in"
  | "grouped"
  | "pricing_only"

interface ReportPdfButtonProps {
  scope: "facility" | "vendor"
  reportType: ReportPdfType | null
  dateRange: { from: string; to: string }
  facilityId?: string
  contractId?: string
  vendorId?: string
}

export function ReportPdfButton({
  scope,
  reportType,
  dateRange,
  facilityId,
  contractId,
  vendorId,
}: ReportPdfButtonProps) {
  const [loading, setLoading] = useState(false)

  async function handleDownload() {
    if (!reportType) return
    setLoading(true)
    try {
      const res = await fetch("/api/reports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "report",
          scope,
          reportType,
          dateRange,
          facilityId:
            scope === "vendor" && facilityId && facilityId !== "all"
              ? facilityId
              : undefined,
          contractId: contractId && contractId !== "all" ? contractId : undefined,
          vendorId:
            scope === "facility" && vendorId && vendorId !== "all"
              ? vendorId
              : undefined,
        }),
      })
      if (!res.ok) {
        const msg = await res.json().catch(() => null)
        throw new Error(msg?.error ?? `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `contract-performance-${reportType}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      toast.success("PDF downloaded")
    } catch (err) {
      toast.error(clientErrorMessage(err, "Failed to export PDF"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={handleDownload}
      disabled={loading || !reportType}
      title={
        reportType
          ? "Download this report as PDF"
          : "PDF export is available on the contract-performance tabs"
      }
      className="gap-2"
    >
      {loading ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <Download className="size-4" />
      )}
      Download PDF
    </Button>
  )
}

export function tabToPdfReportType(tab: string): ReportPdfType | null {
  switch (tab) {
    case "usage":
      return "usage"
    case "pricing":
      return "pricing_only"
    case "service":
      return "service"
    case "capital":
      return "capital"
    case "tie_in":
      return "tie_in"
    case "grouped":
      return "grouped"
    default:
      return null
  }
}
