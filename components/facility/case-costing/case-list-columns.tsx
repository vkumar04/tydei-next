"use client"

import Link from "next/link"
import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatCalendarDate, formatCurrency, formatPercent } from "@/lib/formatting"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"
import { ReimbursementBasisBadge } from "./reimbursement-basis"
import { complianceBadgeVariant } from "@/lib/case-costing/compliance"

export interface CaseListRow {
  id: string
  caseNumber: string
  surgeon: string
  date: string | Date
  cpt: string
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  reimbursementContractName: string | null
  marginPct: number
  grossMargin: number
  trend: string
  compliancePct: number
  supplyCount: number
  onContractCount: number
}

export const caseListColumns: ColumnDef<CaseListRow>[] = [
  {
    accessorKey: "caseNumber",
    header: "Case #",
    meta: { filterVariant: "text", filterLabel: "Case #" },
    cell: ({ row }) => (
      <Link
        href={`/dashboard/case-costing/cases/${row.original.id}`}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        {row.original.caseNumber}
      </Link>
    ),
  },
  {
    accessorKey: "date",
    header: "Date",
    meta: { filterVariant: "none" },
    cell: ({ row }) => formatCalendarDate(row.original.date),
  },
  {
    accessorKey: "surgeon",
    header: "Surgeon",
    meta: { filterVariant: "select", filterLabel: "Surgeon" },
    cell: ({ row }) => row.original.surgeon,
  },
  {
    accessorKey: "cpt",
    header: "CPT",
    meta: { filterVariant: "select", filterLabel: "CPT" },
    cell: ({ row }) => <Badge variant="outline">{row.original.cpt}</Badge>,
  },
  {
    accessorKey: "totalSpend",
    header: "Spend",
    accessorFn: (row) => row.totalSpend,
    meta: { filterVariant: "range", filterLabel: "Spend" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.totalSpend)}
      </span>
    ),
  },
  {
    accessorKey: "totalReimbursement",
    header: "Reimb.",
    accessorFn: (row) => row.totalReimbursement,
    meta: { filterVariant: "range", filterLabel: "Reimb." },
    cell: ({ row }) => (
      <div className="flex flex-col items-start gap-1">
        <span className="text-right tabular-nums">
          {row.original.totalReimbursement > 0
            ? formatCurrency(row.original.totalReimbursement)
            : "—"}
        </span>
        <ReimbursementBasisBadge
          amount={row.original.totalReimbursement}
          basis={row.original.reimbursementBasis}
          contractName={row.original.reimbursementContractName}
        />
      </div>
    ),
  },
  {
    id: "margin",
    header: "Margin",
    accessorFn: (row) => row.marginPct,
    meta: { filterVariant: "range", filterLabel: "Margin %" },
    cell: ({ row }) => {
      const r = row.original
      return (
        <span
          className={cn(
            "text-right font-medium tabular-nums",
            r.totalReimbursement === 0
              ? "text-muted-foreground"
              : r.grossMargin >= 0
                ? "text-green-600 dark:text-green-400"
                : "text-red-600 dark:text-red-400",
          )}
        >
          {r.totalReimbursement > 0
            ? `${formatPercent(r.marginPct)} · ${formatCurrency(r.grossMargin)}`
            : "—"}
        </span>
      )
    },
  },
  {
    id: "compliance",
    header: "Compliance",
    accessorFn: (row) => row.compliancePct,
    meta: { filterVariant: "range", filterLabel: "Compliance %" },
    cell: ({ row }) => {
      const r = row.original
      if (r.supplyCount === 0) {
        return (
          <span className="text-xs text-muted-foreground">No supplies</span>
        )
      }
      return (
        <div className="flex items-center gap-2">
          <Badge
            variant={complianceBadgeVariant(r.compliancePct)}
          >
            {formatPercent(r.compliancePct, 0)}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {r.onContractCount}/{r.supplyCount} on contract
          </span>
        </div>
      )
    },
  },
]
