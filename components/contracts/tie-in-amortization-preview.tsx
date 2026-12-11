"use client"

import { useMemo, useState } from "react"
import { useMountTime } from "@/hooks/use-mount-time"
import { ChevronDown, ChevronRight } from "lucide-react"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { formatCurrency } from "@/lib/formatting"
import { buildScheduleForTerm } from "@/lib/contracts/tie-in-schedule"
import { capitalItemsScheduleProblem } from "@/lib/contracts/custom-capital-schedule"

interface CustomRow {
  periodNumber: number
  amortizationDue: number
}

interface TieInAmortizationPreviewProps {
  capitalCost: number | null | undefined
  downPayment: number | null | undefined
  interestRate: number | null | undefined
  termMonths: number | null | undefined
  paymentCadence: "monthly" | "quarterly" | "semi_annual" | "annual" | undefined
  effectiveStart: string
  amortizationShape: "symmetrical" | "custom"
  customRows?: CustomRow[]
  onCustomRowsChange: (rows: CustomRow[]) => void
  hideBalanceProblem?: boolean
}

function monthsPerPeriod(
  p: "monthly" | "quarterly" | "semi_annual" | "annual",
): number {
  switch (p) {
    case "monthly":
      return 1
    case "quarterly":
      return 3
    case "semi_annual":
      return 6
    case "annual":
      return 12
  }
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date)
  d.setUTCMonth(d.getUTCMonth() + months)
  return d
}

function formatPeriodDate(iso: string): string {
  if (!iso) return "—"
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    })
  } catch {
    return iso
  }
}

export function TieInAmortizationPreview({
  capitalCost,
  downPayment,
  interestRate,
  termMonths,
  paymentCadence,
  effectiveStart,
  amortizationShape,
  customRows,
  onCustomRowsChange,
  hideBalanceProblem = false,
}: TieInAmortizationPreviewProps) {
  const [open, setOpen] = useState(true)
  const cadence = paymentCadence ?? "monthly"
  const mountTime = useMountTime()

  const symmetricalSchedule = useMemo(() => {
    const entries = buildScheduleForTerm({
      capitalCost,
      downPayment,
      interestRate,
      termMonths,
      paymentCadence: cadence,
    })
    if (entries.length === 0) return []
    const start = effectiveStart ? new Date(effectiveStart) : mountTime
    const step = monthsPerPeriod(cadence)
    return entries.map((e) => ({
      ...e,
      periodDate: addMonths(start, e.periodNumber * step).toISOString(),
    }))
  }, [
    capitalCost,
    downPayment,
    interestRate,
    termMonths,
    cadence,
    effectiveStart,
    mountTime,
  ])

  const isIncomplete =
    capitalCost == null ||
    interestRate == null ||
    termMonths == null ||
    Number(capitalCost) <= 0 ||
    Number(termMonths) <= 0

  const customDisplayRows = useMemo(() => {
    if (symmetricalSchedule.length === 0) return []
    const start = effectiveStart ? new Date(effectiveStart) : mountTime
    const step = monthsPerPeriod(cadence)
    const interestPerPeriod = (Number(interestRate ?? 0) * step) / 12

    let opening = Math.max(
      0,
      Number(capitalCost ?? 0) - Number(downPayment ?? 0),
    )
    const rows = []
    for (const [idx, sym] of symmetricalSchedule.entries()) {
      const periodNumber = sym.periodNumber
      const override = customRows?.find(
        (r) => r.periodNumber === periodNumber,
      )
      const amortizationDue =
        override?.amortizationDue != null
          ? override.amortizationDue
          : sym.amortizationDue
      const interestCharge = opening * interestPerPeriod
      const principalDue = amortizationDue - interestCharge
      const closingBalance = opening - principalDue
      const row = {
        periodNumber,
        periodDate: addMonths(
          start,
          periodNumber * step,
        ).toISOString(),
        openingBalance: opening,
        interestCharge,
        principalDue,
        amortizationDue,
        closingBalance,
        index: idx,
      }
      opening = closingBalance
      rows.push(row)
    }
    return rows
  }, [
    symmetricalSchedule,
    customRows,
    capitalCost,
    downPayment,
    interestRate,
    cadence,
    effectiveStart,
    mountTime,
  ])

  const balanceProblem =
    amortizationShape === "custom" &&
    !hideBalanceProblem &&
    customDisplayRows.length > 0
      ? capitalItemsScheduleProblem([
          {
            contractTotal: Number(capitalCost ?? 0),
            initialSales: Number(downPayment ?? 0),
            interestRate: Number(interestRate ?? 0),
            paymentCadence: cadence,
            paymentType: "variable",
            customRows: customDisplayRows.map((r) => ({
              periodNumber: r.periodNumber,
              amortizationDue: r.amortizationDue,
            })),
          },
        ])
      : null

  function updateCustomRow(periodNumber: number, amount: number) {
    const next: CustomRow[] = customDisplayRows.map((r) => ({
      periodNumber: r.periodNumber,
      amortizationDue:
        r.periodNumber === periodNumber ? amount : r.amortizationDue,
    }))
    onCustomRowsChange(next)
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="rounded-md border bg-muted/20">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="w-full justify-between px-3 py-2 text-sm font-medium"
          >
            <span className="flex items-center gap-2">
              {open ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
              Amortization Schedule (preview)
            </span>
            <span className="text-xs text-muted-foreground">
              {amortizationShape === "custom" ? "Custom" : "Symmetrical"} ·{" "}
              {symmetricalSchedule.length} period(s)
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-3 px-3 pb-3">
          {isIncomplete ? (
            <p className="text-xs text-muted-foreground">
              Fill capital cost, interest rate, and term months to preview.
            </p>
          ) : amortizationShape === "symmetrical" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-1.5 pr-2 text-left font-medium">#</th>
                    <th className="py-1.5 pr-2 text-left font-medium">
                      Period Date
                    </th>
                    <th className="py-1.5 pr-2 text-right font-medium">
                      Opening
                    </th>
                    <th className="py-1.5 pr-2 text-right font-medium">
                      Interest
                    </th>
                    <th className="py-1.5 pr-2 text-right font-medium">
                      Principal
                    </th>
                    <th className="py-1.5 pr-2 text-right font-medium">
                      Amort. Due
                    </th>
                    <th className="py-1.5 text-right font-medium">Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {symmetricalSchedule.map((row) => (
                    <tr key={row.periodNumber} className="border-b last:border-0">
                      <td className="py-1.5 pr-2 font-medium">
                        {row.periodNumber}
                      </td>
                      <td className="py-1.5 pr-2 text-muted-foreground">
                        {formatPeriodDate(row.periodDate)}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {formatCurrency(row.openingBalance)}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {formatCurrency(row.interestCharge)}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {formatCurrency(row.principalDue)}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">
                        {formatCurrency(row.amortizationDue)}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {formatCurrency(row.closingBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-2">
              {balanceProblem && (
                <div
                  data-testid="amortization-preview-balance-problem"
                  className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"
                >
                  {balanceProblem}
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr className="border-b">
                      <th className="py-1.5 pr-2 text-left font-medium">#</th>
                      <th className="py-1.5 pr-2 text-left font-medium">
                        Period Date
                      </th>
                      <th className="py-1.5 pr-2 text-right font-medium">
                        Amort. Due (editable)
                      </th>
                      <th className="py-1.5 text-right font-medium">Closing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customDisplayRows.map((row) => (
                      <tr
                        key={row.periodNumber}
                        className="border-b last:border-0"
                      >
                        <td className="py-1.5 pr-2 font-medium">
                          {row.periodNumber}
                        </td>
                        <td className="py-1.5 pr-2 text-muted-foreground">
                          {formatPeriodDate(row.periodDate)}
                        </td>
                        <td className="py-1.5 pr-2 text-right">
                          <Input
                            type="number"
                            step="0.01"
                            className="ml-auto h-7 w-32 text-right tabular-nums"
                            value={row.amortizationDue}
                            onChange={(e) =>
                              updateCustomRow(
                                row.periodNumber,
                                e.target.value === ""
                                  ? 0
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatCurrency(row.closingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CollapsibleContent>
      </div>
    </Collapsible>
  )
}
