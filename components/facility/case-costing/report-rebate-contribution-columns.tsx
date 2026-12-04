"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { formatCompliancePercent } from "@/lib/case-costing/compliance"

export interface RebateContributionRow {
  name: string
  cases: number
  spend: number
  estRebate: number
  complianceRate: number | null
}

export const rebateContributionColumns: ColumnDef<RebateContributionRow>[] = [
  {
    accessorKey: "name",
    header: "Surgeon",
    meta: { filterVariant: "text", filterLabel: "Surgeon" },
    cell: ({ row }) => (
      <span className="font-medium">{row.original.name}</span>
    ),
  },
  {
    accessorKey: "cases",
    header: "Cases",
    accessorFn: (row) => row.cases,
    meta: { filterVariant: "range", filterLabel: "Cases" },
    cell: ({ row }) => (
      <span className="tabular-nums">{row.original.cases}</span>
    ),
  },
  {
    accessorKey: "spend",
    header: "Spend",
    accessorFn: (row) => row.spend,
    meta: { filterVariant: "range", filterLabel: "Spend" },
    cell: ({ row }) => (
      <span className="tabular-nums">
        ${Math.round(row.original.spend).toLocaleString()}
      </span>
    ),
  },
  {
    accessorKey: "estRebate",
    header: "Est. Rebate",
    accessorFn: (row) => row.estRebate,
    meta: { filterVariant: "range", filterLabel: "Est. Rebate" },
    cell: ({ row }) => (
      <span className="tabular-nums text-green-600 dark:text-green-400">
        ${Math.round(row.original.estRebate).toLocaleString()}
      </span>
    ),
  },
  {
    accessorKey: "complianceRate",
    header: "Compliance %",
    accessorFn: (row) => row.complianceRate,
    meta: { filterVariant: "range", filterLabel: "Compliance %" },
    cell: ({ row }) => {
      const rate = row.original.complianceRate
      if (rate === null) {
        return (
          <span
            className="text-muted-foreground"
            title="No case supply spend to measure"
          >
            {formatCompliancePercent(rate)}
          </span>
        )
      }
      return (
        <Badge
          variant={rate >= 80 ? "default" : rate >= 50 ? "secondary" : "destructive"}
        >
          {formatCompliancePercent(rate)}
        </Badge>
      )
    },
  },
]
