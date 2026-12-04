"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { formatCompliancePercent } from "@/lib/case-costing/compliance"
import { TrendingUp, TrendingDown, Minus } from "lucide-react"
import {
  estimatedCoverageSuffix,
  pricedCoverageLabel,
} from "@/lib/case-costing/priced-margin"

export interface SurgeonComparisonRow {
  name: string
  cases: number
  pricedCases: number
  estimatedCases: number
  totalSpend: number
  avgMarginPerPricedCase: number | null
  complianceRate: number | null
  totalReimbursement: number
}

export const surgeonComparisonColumns: ColumnDef<SurgeonComparisonRow>[] = [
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
    accessorKey: "totalSpend",
    header: "Total Spend",
    accessorFn: (row) => row.totalSpend,
    meta: { filterVariant: "range", filterLabel: "Total Spend" },
    cell: ({ row }) => (
      <span className="tabular-nums">
        ${Math.round(row.original.totalSpend).toLocaleString()}
      </span>
    ),
  },
  {
    id: "avgMarginPerPricedCase",
    header: "Avg Margin / Priced Case",
    accessorFn: (row) => row.avgMarginPerPricedCase ?? undefined,
    sortUndefined: "last",
    meta: { filterVariant: "range", filterLabel: "Avg Margin / Priced Case" },
    cell: ({ row }) => {
      const value = row.original.avgMarginPerPricedCase
      return (
        <div>
          {value === null ? (
            <span className="tabular-nums text-muted-foreground">—</span>
          ) : (
            <span
              className={
                value >= 0
                  ? "tabular-nums text-green-600 dark:text-green-400"
                  : "tabular-nums text-red-600 dark:text-red-400"
              }
            >
              {value < 0 ? "-" : ""}${Math.abs(Math.round(value)).toLocaleString()}
            </span>
          )}
          <div className="text-xs text-muted-foreground">
            {pricedCoverageLabel(row.original.pricedCases, row.original.cases)}
            {estimatedCoverageSuffix(row.original.estimatedCases)}
          </div>
        </div>
      )
    },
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
  {
    id: "trend",
    header: "Trend",
    enableSorting: false,
    meta: { filterVariant: "none" },
    cell: ({ row }) => {
      const value = row.original.avgMarginPerPricedCase
      if (value === null) return <Minus className="size-4 text-muted-foreground" />
      return value >= 0 ? (
        <TrendingUp className="size-4 text-green-600 dark:text-green-400" />
      ) : (
        <TrendingDown className="size-4 text-red-600 dark:text-red-400" />
      )
    },
  },
]
