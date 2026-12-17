"use client"

import {
  reportSeverityBandFor,
  type PriceVarianceSeverityBand,
} from "@/lib/reports/price-variance-bands"
import type { ColumnDef } from "@/components/shared/tables/table-features"
import type { COGRecord, COGMatchStatus } from "@/lib/generated/prisma/client"
import { Badge } from "@/components/ui/badge"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import {
  SAVINGS_SUPPRESSED_DETAIL,
  SAVINGS_SUPPRESSED_LABEL,
  SAVINGS_SUPPRESSED_SHORT,
  cogRowPriceDiscrepancyReason,
} from "@/lib/cog/savings"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { Edit, HelpCircle, StickyNote, Trash2 } from "lucide-react"

type COGRecordWithVendor = COGRecord & {
  vendor: { id: string; name: string } | null
  _onContract?: boolean
}

export const MATCH_STATUS_META: Record<
  COGMatchStatus,
  { label: string; description: string; className: string }
> = {
  pending: {
    label: "Pending",
    description: "Not yet analyzed (pre-enrichment).",
    className:
      "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  },
  on_contract: {
    label: "On Contract",
    description: "Matches an active contract.",
    className:
      "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200",
  },
  off_contract_item: {
    label: "Not Priced",
    description:
      "This item is under the contract's vendor but isn't listed in the contract's pricing file. Upload pricing to mark it as On Contract.",
    className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  },
  out_of_scope: {
    label: "Out of Scope",
    description: "Vendor isn't under any contract at all.",
    className:
      "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  },
  unknown_vendor: {
    label: "Unknown Vendor",
    description: "Vendor name couldn't be resolved to a known vendor.",
    className:
      "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  },
  price_variance: {
    label: "Price Variance",
    description:
      "Matches a contract but the invoice price differs materially from the contract price.",
    className:
      "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200",
  },
}

const MATCH_STATUS_ORDER: COGMatchStatus[] = [
  "on_contract",
  "price_variance",
  "off_contract_item",
  "out_of_scope",
  "unknown_vendor",
  "pending",
]

const VARIANCE_TONE_CLASS: Record<PriceVarianceSeverityBand, string> = {
  minor: "text-muted-foreground",
  moderate: "text-amber-600 dark:text-amber-400",
  major: "text-red-600 dark:text-red-400",
}

export function cogVarianceTone(variance: number | null): string {
  if (variance === null) return VARIANCE_TONE_CLASS.minor
  return VARIANCE_TONE_CLASS[reportSeverityBandFor(Math.abs(variance))]
}

export function cogVarianceSortValue(row: {
  variancePercent: unknown
  savingsAmount: unknown
  savingsSuppressedReason: string | null | undefined
  uomMismatch: boolean | null | undefined
}): number | undefined {
  if (cogRowPriceDiscrepancyReason(row)) return undefined
  if (row.variancePercent === null || row.variancePercent === undefined) return undefined
  return Number(row.variancePercent)
}

interface COGColumnOptions {
  onDelete: (record: COGRecordWithVendor) => void
  onEdit: (record: COGRecordWithVendor) => void
}

export function getCOGColumns({
  onDelete,
  onEdit,
}: COGColumnOptions): ColumnDef<COGRecordWithVendor>[] {
  return [
    {
      accessorKey: "poNumber",
      header: "PO #",
      meta: { filterVariant: "text", filterLabel: "PO #" },
      cell: ({ row }) => (
        <span className="tabular-nums text-sm">
          {row.original.poNumber ?? "\u2014"}
        </span>
      ),
    },
    {
      accessorKey: "transactionDate",
      header: "PO Date",
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {formatCalendarDate(row.original.transactionDate)}
        </span>
      ),
    },
    {
      accessorKey: "inventoryNumber",
      header: "Item #",
      meta: { filterVariant: "text", filterLabel: "Item #" },
      cell: ({ row }) => (
        <span className="tabular-nums text-sm">
          {row.original.inventoryNumber}
        </span>
      ),
    },
    {
      accessorKey: "inventoryDescription",
      header: "Description",
      meta: { filterVariant: "text", filterLabel: "Description" },
      cell: ({ row }) => (
        <span
          className="font-medium line-clamp-1"
          title={row.original.inventoryDescription}
        >
          {row.original.inventoryDescription}
        </span>
      ),
    },
    {
      accessorKey: "vendor.name",
      header: "Vendor",
      meta: { filterVariant: "select", filterLabel: "Vendor" },
      cell: ({ row }) =>
        row.original.vendor?.name ?? row.original.vendorName ?? "\u2014",
    },
    {
      accessorKey: "category",
      header: "Category",
      meta: { filterVariant: "select", filterLabel: "Category" },
      cell: ({ row }) => (
        <span className={row.original.category ? "" : "text-muted-foreground"}>
          {row.original.category ?? "\u2014"}
        </span>
      ),
    },
    {
      accessorKey: "quantity",
      header: "Qty",
      accessorFn: (row) =>
        (row as COGRecordWithVendor & { quantity?: number }).quantity ?? 1,
      meta: { filterVariant: "range", filterLabel: "Qty" },
      cell: ({ row }) => (
        <span className="text-center">
          {(row.original as COGRecordWithVendor & { quantity?: number }).quantity ?? 1}
        </span>
      ),
    },
    {
      accessorKey: "unitCost",
      header: "Unit Price",
      accessorFn: (row) => Number(row.unitCost),
      meta: { filterVariant: "range", filterLabel: "Unit Price" },
      cell: ({ row }) => (
        <span className="text-right font-medium">
          {formatCurrency(Number(row.original.unitCost))}
        </span>
      ),
    },
    {
      id: "multiplier",
      header: "Multiplier",
      meta: { filterVariant: "none" },
      cell: ({ row }) => {
        const r = row.original
        const unit = Number(r.unitCost)
        const qty = (r as COGRecordWithVendor & { quantity?: number }).quantity ?? 1
        const ext = r.extendedPrice === null || r.extendedPrice === undefined
          ? null
          : Number(r.extendedPrice)
        if (ext === null || unit === 0 || qty === 0) {
          return <span className="text-muted-foreground text-right">{"—"}</span>
        }
        const mult = ext / (unit * qty)
        const isOne = Math.abs(mult - 1) < 0.001
        return (
          <span className={`text-right tabular-nums ${isOne ? "text-muted-foreground" : "font-medium"}`}>
            {isOne ? "1.00×" : `${mult.toFixed(2)}×`}
          </span>
        )
      },
    },
    {
      accessorKey: "extendedPrice",
      header: "Extended",
      accessorFn: (row) =>
        row.extendedPrice === null || row.extendedPrice === undefined
          ? 0
          : Number(row.extendedPrice),
      meta: { filterVariant: "range", filterLabel: "Extended" },
      cell: ({ row }) => (
        <span className="text-right font-medium">
          {row.original.extendedPrice
            ? formatCurrency(Number(row.original.extendedPrice))
            : "\u2014"}
        </span>
      ),
    },
    {
      id: "contractPrice",
      header: "Contract Price",
      accessorFn: (row) =>
        row.contractPrice === null || row.contractPrice === undefined
          ? 0
          : Number(row.contractPrice),
      meta: { filterVariant: "range", filterLabel: "Contract Price" },
      cell: ({ row }) => {
        const raw = row.original.contractPrice
        if (raw === null || raw === undefined) {
          return <span className="text-muted-foreground text-right">{"\u2014"}</span>
        }
        return (
          <span className="text-right font-medium tabular-nums">
            {formatCurrency(Number(raw))}
          </span>
        )
      },
    },
    {
      id: "savings",
      header: "Savings",
      accessorFn: (row) =>
        row.savingsAmount === null || row.savingsAmount === undefined
          ? 0
          : Number(row.savingsAmount),
      meta: { filterVariant: "range", filterLabel: "Savings" },
      cell: ({ row }) => {
        const raw = row.original.savingsAmount
        if (raw === null || raw === undefined) {
          const reason = cogRowPriceDiscrepancyReason(row.original)
          if (reason) {
            return (
              <span
                className="flex flex-col text-xs text-amber-600 dark:text-amber-400"
                title={SAVINGS_SUPPRESSED_DETAIL[reason]}
              >
                <span className="font-medium">{SAVINGS_SUPPRESSED_LABEL}</span>
                <span>{SAVINGS_SUPPRESSED_SHORT[reason]}</span>
              </span>
            )
          }
          return <span className="text-muted-foreground">—</span>
        }
        const amount = Number(raw)
        const tone =
          amount > 0
            ? "text-emerald-600 dark:text-emerald-400"
            : amount < 0
              ? "text-red-600 dark:text-red-400"
              : "text-muted-foreground"
        return (
          <span className={`text-right font-medium tabular-nums ${tone}`}>
            {amount > 0 ? "+" : ""}
            {formatCurrency(amount)}
          </span>
        )
      },
    },
    {
      id: "variance",
      header: "Variance",
      accessorFn: cogVarianceSortValue,
      sortUndefined: "last",
      meta: { filterVariant: "range", filterLabel: "Variance" },
      cell: ({ row }) => {
        const reason = cogRowPriceDiscrepancyReason(row.original)
        if (reason) {
          return (
            <span
              className="text-xs font-medium text-muted-foreground"
              title={SAVINGS_SUPPRESSED_DETAIL[reason]}
            >
              {SAVINGS_SUPPRESSED_SHORT[reason]}
            </span>
          )
        }
        const raw = row.original.variancePercent
        if (raw === null || raw === undefined) {
          return <span className="text-muted-foreground">—</span>
        }
        const pct = Number(raw)
        return (
          <span
            className={`text-right font-medium tabular-nums ${cogVarianceTone(
              pct
            )}`}
          >
            {pct > 0 ? "+" : ""}
            {pct.toFixed(1)}%
          </span>
        )
      },
    },
    {
      id: "status",
      accessorFn: (row) => {
        const status = row.matchStatus as COGMatchStatus | undefined
        let resolved: COGMatchStatus
        if (!status || status === "pending") {
          const onContract =
            row._onContract ?? (row.category && row.category !== "")
          resolved = onContract ? "on_contract" : "pending"
        } else {
          resolved = status
        }
        return MATCH_STATUS_META[resolved].label
      },
      meta: { filterVariant: "select", filterLabel: "Match Status" },
      header: () => (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex items-center gap-1 cursor-help">
                Match Status
                <HelpCircle
                  className="h-3.5 w-3.5 text-muted-foreground"
                  aria-label="Match status legend"
                />
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[320px] space-y-1.5 p-3">
              <p className="font-medium text-xs">Match status meanings</p>
              <ul className="space-y-1 text-xs">
                {MATCH_STATUS_ORDER.map((key) => {
                  const meta = MATCH_STATUS_META[key]
                  return (
                    <li key={key} className="flex gap-2">
                      <span className="font-medium whitespace-nowrap">
                        {meta.label}:
                      </span>
                      <span className="text-muted-foreground">
                        {meta.description}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
      cell: ({ row }) => {
        const status = row.original.matchStatus as COGMatchStatus | undefined
        let resolved: COGMatchStatus
        if (!status || status === "pending") {
          const onContract =
            row.original._onContract ??
            (row.original.category && row.original.category !== "")
          resolved = onContract ? "on_contract" : "pending"
        } else {
          resolved = status
        }
        const meta = MATCH_STATUS_META[resolved]
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge className={`${meta.className} cursor-help`}>
                  {meta.label}
                </Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-[260px]">
                {meta.description}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )
      },
    },
    {
      accessorKey: "notes",
      header: () => <span className="sr-only">Notes</span>,
      meta: { filterVariant: "none" },
      cell: ({ row }) => {
        const notes = row.original.notes
        if (!notes) return null
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center text-muted-foreground hover:text-foreground"
                  aria-label="View notes"
                >
                  <StickyNote className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[320px] whitespace-pre-wrap">
                {notes}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )
      },
      size: 40,
    },
    {
      id: "actions",
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <TableActionMenu
          actions={[
            {
              label: "Edit",
              icon: Edit,
              onClick: () => onEdit(row.original),
            },
            {
              label: "Delete",
              icon: Trash2,
              onClick: () => onDelete(row.original),
              variant: "destructive",
            },
          ]}
        />
      ),
    },
  ]
}
