"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { Calendar, Download, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  PERIOD_RANGES,
  PERIOD_RANGE_LABELS,
  getPeriodRangeStart,
  isPeriodRange,
  type PeriodRange,
} from "@/lib/dates/period-range"
import {
  downloadReportPdf,
  reportPdfDateRange,
} from "@/lib/reports/download-report-pdf"

export interface PerformanceControlBarProps {
  timeRange: PeriodRange
  onTimeRangeChange: (next: PeriodRange) => void
  contractCount: number
  facilityCount: number
}

export function PerformanceControlBar({
  timeRange,
  onTimeRangeChange,
  contractCount,
  facilityCount,
}: PerformanceControlBarProps) {
  const [exporting, setExporting] = useState(false)

  async function handleExport() {
    setExporting(true)
    try {
      const now = new Date()
      await downloadReportPdf(
        {
          type: "vendor-report",
          vendorReport: "performance",
          dateRange: reportPdfDateRange(getPeriodRangeStart(timeRange, now), now),
        },
        `vendor-performance-${timeRange}.pdf`,
      )
      toast.success("Performance report downloaded")
    } catch (err) {
      toast.error("Could not export the performance report", {
        description: clientErrorMessage(err, "The PDF could not be generated."),
      })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 shadow-xs">
      <div className="flex min-w-[220px] items-center gap-2">
        <Label
          htmlFor="perf-time-range"
          className="text-xs uppercase tracking-wider text-muted-foreground"
        >
          <Calendar className="mr-1 inline h-3.5 w-3.5" />
          Range
        </Label>
        <Select
          value={timeRange}
          onValueChange={(next) => {
            if (isPeriodRange(next)) onTimeRangeChange(next)
          }}
        >
          <SelectTrigger
            id="perf-time-range"
            className="border-0 shadow-none focus-visible:ring-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PERIOD_RANGES.map((range) => (
              <SelectItem key={range} value={range}>
                {PERIOD_RANGE_LABELS[range]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Separator orientation="vertical" className="h-6" />

      <div className="flex items-center gap-6">
        <div className="flex flex-col">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Contracts
          </span>
          <span className="text-sm font-semibold tabular-nums">
            {contractCount}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            Facilities
          </span>
          <span className="text-sm font-semibold tabular-nums">
            {facilityCount}
          </span>
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        className="ml-auto gap-2"
        onClick={handleExport}
        disabled={exporting}
      >
        {exporting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Download className="h-4 w-4" />
        )}
        Export Report
      </Button>
    </div>
  )
}
