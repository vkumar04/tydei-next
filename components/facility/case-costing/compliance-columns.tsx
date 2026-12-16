"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { formatCurrency, formatPercent } from "@/lib/formatting"
import type { CaseComplianceWithNumber } from "@/lib/actions/case-costing/compliance"
import { complianceBadgeVariant } from "@/lib/case-costing/compliance"

export const complianceColumns: ColumnDef<CaseComplianceWithNumber>[] = [
  {
    accessorKey: "caseNumber",
    header: "Case",
    meta: { filterVariant: "text", filterLabel: "Case" },
    cell: ({ row }) => (
      <span className="tabular-nums text-xs">{row.original.caseNumber}</span>
    ),
  },
  {
    accessorKey: "surgeonName",
    header: "Surgeon",
    meta: { filterVariant: "select", filterLabel: "Surgeon" },
    cell: ({ row }) =>
      row.original.surgeonName ?? (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    accessorKey: "totalSupplySpend",
    header: "Total supply spend",
    accessorFn: (row) => row.totalSupplySpend,
    meta: { filterVariant: "range", filterLabel: "Total supply spend" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.totalSupplySpend)}
      </span>
    ),
  },
  {
    accessorKey: "onContractSpend",
    header: "On contract",
    accessorFn: (row) => row.onContractSpend,
    meta: { filterVariant: "range", filterLabel: "On contract" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.onContractSpend)}
      </span>
    ),
  },
  {
    accessorKey: "offContractSpend",
    header: "Off contract",
    accessorFn: (row) => row.offContractSpend,
    meta: { filterVariant: "range", filterLabel: "Off contract" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.offContractSpend)}
      </span>
    ),
  },
  {
    id: "supplies",
    header: "Supplies",
    meta: { filterVariant: "none" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums text-muted-foreground">
        {row.original.suppliesOnContract}/{row.original.suppliesTotal}
      </span>
    ),
  },
  {
    accessorKey: "compliancePercent",
    header: "Compliance",
    accessorFn: (row) => row.compliancePercent,
    meta: { filterVariant: "range", filterLabel: "Compliance %" },
    cell: ({ row }) => {
      const pct = row.original.compliancePercent
      return (
        <Badge
          variant={
            complianceBadgeVariant(pct)
          }
        >
          {formatPercent(pct, 0)}
        </Badge>
      )
    },
  },
]
