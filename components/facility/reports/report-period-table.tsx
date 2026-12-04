"use client"

import { formatCurrency, formatDateRange } from "@/lib/formatting"
import type { ContractPeriodRow } from "./report-columns"

interface ReportPeriodTableProps {
  periods: ContractPeriodRow[]
  canonicalTotals?: {
    rebateEarned: number
    rebateCollected: number
  }
}

export function ReportPeriodTable({ periods, canonicalTotals }: ReportPeriodTableProps) {
  const totalSpend = periods.reduce((s, p) => s + p.totalSpend, 0)
  const totalRebateEarned =
    canonicalTotals?.rebateEarned ?? periods.reduce((s, p) => s + p.rebateEarned, 0)
  const totalRebateCollected =
    canonicalTotals?.rebateCollected ?? periods.reduce((s, p) => s + p.rebateCollected, 0)

  return (
    <div className="rounded-lg border overflow-hidden mb-6">
      <table className="w-full text-sm">
        <thead className="bg-muted/50">
          <tr>
            <th className="px-4 py-3 text-left font-medium">#</th>
            <th className="px-4 py-3 text-left font-medium">Period</th>
            <th className="px-4 py-3 text-right font-medium">Spend</th>
            <th className="px-4 py-3 text-right font-medium">Rebate Earned</th>
            <th
              className="px-4 py-3 text-right font-medium"
              title="Collected so far on the rebates earned in this period"
            >
              Rebate Collected (on Earned)
            </th>
          </tr>
        </thead>
        <tbody>
          {periods.map((row, index) => (
            <tr key={row.id} className="border-t">
              <td className="px-4 py-3">{index + 1}</td>
              <td className="px-4 py-3 whitespace-nowrap">
                {formatDateRange(row.periodStart, row.periodEnd)}
              </td>
              <td className="px-4 py-3 text-right">{formatCurrency(row.totalSpend)}</td>
              <td className="px-4 py-3 text-right">{formatCurrency(row.rebateEarned)}</td>
              <td className="px-4 py-3 text-right">{formatCurrency(row.rebateCollected)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-primary text-primary-foreground">
          <tr>
            <td colSpan={2} className="px-4 py-3 font-medium">Total (selected range)</td>
            <td className="px-4 py-3 text-right font-medium">{formatCurrency(totalSpend)}</td>
            <td className="px-4 py-3 text-right font-medium">{formatCurrency(totalRebateEarned)}</td>
            <td className="px-4 py-3 text-right font-medium">
              {formatCurrency(totalRebateCollected)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
