"use client"

import { useQuery } from "@tanstack/react-query"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Badge } from "@/components/ui/badge"
import { formatCurrency, formatDateRange, formatPercent } from "@/lib/formatting"
import { OutstandingAmount } from "@/components/contracts/outstanding-amount"
import { termTypeLabel } from "@/lib/reports/labels"
import { getRebateBreakdownByType } from "@/lib/actions/reports/by-rebate-type"
import { queryKeys } from "@/lib/query-keys"

export function ReportsByRebateTypeTab({
  vendorId = "all",
  dateRange,
}: {
  vendorId?: string
  dateRange: { from: string; to: string }
}) {
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.reports.byRebateType(vendorId, dateRange),
    queryFn: () =>
      getRebateBreakdownByType({
        vendorId,
        dateFrom: dateRange.from,
        dateTo: dateRange.to,
      }),
  })

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Earned Rebates by Type</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    )
  }
  if (!data || data.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No rebates earned in {formatDateRange(dateRange.from, dateRange.to)}.
          Once rebates accrue for a period ending in this range, this view
          breaks them down by term type.
        </CardContent>
      </Card>
    )
  }
  const total = data.reduce((s, r) => s + r.earned, 0)
  const totalCollected = data.reduce((s, r) => s + r.collected, 0)
  const totalOutstanding = data.reduce((s, r) => s + r.outstanding, 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Earned Rebates by Type</CardTitle>
        <CardDescription>
          Rebates earned for pay periods ending{" "}
          {formatDateRange(dateRange.from, dateRange.to)}, grouped by the
          contract term that earned them. Collected is what has been
          collected on those rebates, not cash received in the range.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-medium">Term type</th>
                <th className="py-2 pr-3 text-right font-medium">Earned</th>
                <th
                  className="py-2 pr-3 text-right font-medium"
                  title="Collected so far on the rebates earned in this range"
                >
                  Collected on Earned
                </th>
                <th className="py-2 pr-3 text-right font-medium">Outstanding</th>
                <th className="py-2 pr-3 text-right font-medium">% of total</th>
                <th className="py-2 pr-3 text-right font-medium">Contracts</th>
                <th className="py-2 text-right font-medium">Entries</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => {
                const pct = total > 0 ? (row.earned / total) * 100 : 0
                return (
                  <tr key={row.termType} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <span className="font-medium">
                        {termTypeLabel(row.termType)}
                      </span>
                      {row.inferred && row.termType !== "manual" && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          type estimated
                        </Badge>
                      )}
                      {row.termType === "manual" && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          entered by users
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.earned)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatCurrency(row.collected)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      <OutstandingAmount amount={row.outstanding} />
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {formatPercent(pct)}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {row.contractCount}
                    </td>
                    <td className="py-2 text-right tabular-nums text-muted-foreground">
                      {row.rowCount}
                    </td>
                  </tr>
                )
              })}
              <tr>
                <td className="py-2 pr-3 font-semibold">Total</td>
                <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                  {formatCurrency(total)}
                </td>
                <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                  {formatCurrency(totalCollected)}
                </td>
                <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                  <OutstandingAmount amount={totalOutstanding} />
                </td>
                <td className="py-2 pr-3" aria-label="Percent of total, not applicable for the total row" />
                <td className="py-2 pr-3" aria-label="Contracts, not applicable for the total row" />
                <td className="py-2" aria-label="Entries, not applicable for the total row" />
              </tr>
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
