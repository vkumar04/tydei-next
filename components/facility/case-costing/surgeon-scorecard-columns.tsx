"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatCurrency } from "@/lib/formatting"
import {
  estimatedCoverageSuffix,
  formatPricedMarginPct,
  pricedCoverageLabel,
  surgeonMarginShown,
  surgeonMarginWithheldNote,
} from "@/lib/case-costing/priced-margin"
import { payorClassesSeenLabel } from "@/lib/case-costing/case-costing-labels"
import {
  compactReimbursement,
  contractedMarginNote,
  reimbursementSplitNote,
} from "@/lib/case-costing/reimbursement-display"
import type { Surgeon } from "@/lib/case-costing/surgeon-derivation"
import { surgeonScoreInputsNote, type ScoreColor } from "@/lib/case-costing/score-calc"
import { UNKNOWN_PAYOR_LABEL } from "@/lib/case-costing/payor-mix"

const COLOR_CLASSES: Record<ScoreColor, string> = {
  green: "bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  red: "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300",
}

export function surgeonScorecardColumnsFor(surgeons: readonly Surgeon[]): ColumnDef<Surgeon>[] {
  if (surgeons.some((s) => s.estimatedCaseCount > 0)) return surgeonScorecardColumns
  return surgeonScorecardColumns.filter(
    (c) => !("accessorKey" in c && c.accessorKey === "totalReimbursement"),
  )
}

export const surgeonScorecardColumns: ColumnDef<Surgeon>[] = [
  {
    accessorKey: "name",
    header: "Surgeon",
    meta: { filterVariant: "text", filterLabel: "Surgeon" },
    cell: ({ row }) => (
      <span className="font-medium">{row.original.name}</span>
    ),
  },
  {
    accessorKey: "specialty",
    header: "Specialty",
    meta: { filterVariant: "select", filterLabel: "Specialty" },
    cell: ({ row }) => (
      <Badge variant="outline">{row.original.specialty}</Badge>
    ),
  },
  {
    accessorKey: "caseCount",
    header: "Cases",
    accessorFn: (row) => row.caseCount,
    meta: { filterVariant: "range", filterLabel: "Cases" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {row.original.caseCount.toLocaleString()}
      </span>
    ),
  },
  {
    accessorKey: "totalSpend",
    header: "Total spend",
    accessorFn: (row) => row.totalSpend,
    meta: { filterVariant: "range", filterLabel: "Total spend" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.totalSpend)}
      </span>
    ),
  },
  {
    accessorKey: "avgSpendPerCase",
    header: "Avg spend",
    accessorFn: (row) => row.avgSpendPerCase,
    meta: { filterVariant: "range", filterLabel: "Avg spend" },
    cell: ({ row }) => (
      <span className="text-right tabular-nums">
        {formatCurrency(row.original.avgSpendPerCase)}
      </span>
    ),
  },
  {
    accessorKey: "totalReimbursement",
    header: "Reimbursement",
    accessorFn: (row) => row.totalReimbursement,
    meta: { filterVariant: "range", filterLabel: "Reimbursement" },
    cell: ({ row }) => {
      const s = row.original
      const note = reimbursementSplitNote(s)
      return (
        <div className="flex flex-col text-right tabular-nums">
          <span>{s.pricedCaseCount > 0 ? compactReimbursement(s.totalReimbursement) : "—"}</span>
          {note && <span className="text-xs text-muted-foreground">{note}</span>}
        </div>
      )
    },
  },
  {
    accessorKey: "avgMarginPct",
    header: "Margin %",
    accessorFn: (row) => row.avgMarginPct ?? undefined,
    sortUndefined: "last",
    meta: { filterVariant: "range", filterLabel: "Margin %" },
    cell: ({ row }) => {
      const s = row.original
      return (
        <div className="flex flex-col text-right tabular-nums">
          <span
            className={cn(
              s.avgMarginPct === null
                ? "text-muted-foreground"
                : s.avgMarginPct >= 30
                  ? "text-green-600 dark:text-green-400"
                  : s.avgMarginPct > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground",
            )}
          >
            {formatPricedMarginPct(s.avgMarginPct)}
          </span>
          <span className="text-xs text-muted-foreground">
            {pricedCoverageLabel(s.pricedCaseCount, s.caseCount)}
            {estimatedCoverageSuffix(s.estimatedCaseCount)}
          </span>
          {surgeonMarginWithheldNote(s.pricedCaseCount) && (
            <span className="text-xs text-muted-foreground">
              {surgeonMarginWithheldNote(s.pricedCaseCount)}
            </span>
          )}
          {surgeonMarginShown(s.pricedCaseCount) && contractedMarginNote(s) && (
            <span className="text-xs text-muted-foreground">{contractedMarginNote(s)}</span>
          )}
        </div>
      )
    },
  },
  {
    id: "payorMix",
    header: "Payor mix",
    meta: { filterVariant: "none" },
    cell: ({ row }) => {
      const s = row.original
      return s.totalPayors > 0 ? (
        <span className="text-xs text-muted-foreground">
          {payorClassesSeenLabel(s.commercialOrPrivatePayors, s.totalPayors)}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">{UNKNOWN_PAYOR_LABEL} payor</span>
      )
    },
  },
  {
    accessorKey: "overallScore",
    header: "Score",
    accessorFn: (row) => row.overallScore,
    meta: { filterVariant: "range", filterLabel: "Score" },
    cell: ({ row }) => {
      const s = row.original
      return (
        <span
          className={cn(
            "inline-flex min-w-[42px] items-center justify-center rounded-full px-2 py-0.5 text-xs font-semibold",
            COLOR_CLASSES[s.color],
          )}
          aria-label={`Overall score ${s.overallScore}, color ${s.color}`}
          title={surgeonScoreInputsNote(s.payorMixScore !== null)}
        >
          {s.overallScore}
        </span>
      )
    },
  },
]
