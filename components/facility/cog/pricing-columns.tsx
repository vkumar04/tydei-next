"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import type { UnifiedPricingRow } from "@/lib/actions/pricing-files"
import { Loader2, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { formatCurrency } from "@/lib/formatting"
import { pricingRowListSavings } from "@/components/facility/cog/pricing-row-savings"

export interface PricingColumnOptions {
  onDelete?: (row: UnifiedPricingRow) => void
  pendingDeleteId?: string | null
}

export function getPricingColumns(
  options: PricingColumnOptions = {},
): ColumnDef<UnifiedPricingRow>[] {
  const { onDelete, pendingDeleteId } = options
  return [
    {
      accessorKey: "vendorItemNo",
      header: "Vendor Item #",
      meta: { filterVariant: "text", filterLabel: "Vendor Item #" },
      cell: ({ row }) => (
        <span className="tabular-nums text-sm">{row.original.vendorItemNo}</span>
      ),
    },
    {
      accessorKey: "productDescription",
      header: "Description",
      meta: { filterVariant: "text", filterLabel: "Description" },
      cell: ({ row }) => (
        <span
          className="max-w-[200px] truncate block"
          title={row.original.productDescription}
        >
          {row.original.productDescription}
        </span>
      ),
    },
    {
      accessorKey: "vendor.name",
      header: "Vendor",
      meta: { filterVariant: "select", filterLabel: "Vendor" },
      cell: ({ row }) => row.original.vendor.name,
    },
    {
      accessorKey: "category",
      header: "Category",
      meta: { filterVariant: "select", filterLabel: "Category" },
      cell: ({ row }) =>
        row.original.category ? (
          <Badge variant="outline">{row.original.category}</Badge>
        ) : (
          <span className="text-muted-foreground">{"\u2014"}</span>
        ),
    },
    {
      accessorKey: "listPrice",
      header: "List Price",
      accessorFn: (row) => Number(row.listPrice ?? 0),
      meta: { filterVariant: "range", filterLabel: "List Price" },
      cell: ({ row }) => (
        <span className="text-right text-muted-foreground">
          {row.original.listPrice
            ? formatCurrency(Number(row.original.listPrice))
            : "\u2014"}
        </span>
      ),
    },
    {
      accessorKey: "contractPrice",
      header: "Contract Price",
      accessorFn: (row) => Number(row.contractPrice ?? 0),
      meta: { filterVariant: "range", filterLabel: "Contract Price" },
      cell: ({ row }) => (
        <span className="text-right font-medium">
          {row.original.contractPrice
            ? formatCurrency(Number(row.original.contractPrice))
            : "\u2014"}
        </span>
      ),
    },
    {
      id: "savings",
      header: "Savings",
      accessorFn: (row) => pricingRowListSavings(row)?.amount ?? null,
      meta: { filterVariant: "range", filterLabel: "Savings" },
      cell: ({ row }) => {
        const savings = pricingRowListSavings(row.original)
        if (!savings) return <span className="text-muted-foreground">{"\u2014"}</span>
        const tone =
          savings.amount > 0
            ? "text-green-600 dark:text-green-400"
            : savings.amount < 0
              ? "text-red-600 dark:text-red-400"
              : "text-muted-foreground"
        return (
          <span className={`text-right ${tone}`}>
            {formatCurrency(savings.amount)}
            {savings.pct === null ? "" : ` (${savings.pct.toFixed(0)}%)`}
          </span>
        )
      },
    },
    {
      id: "carveOutPercent",
      header: "Carve-Out",
      accessorFn: (row) =>
        row.carveOutPercent == null ? 0 : Number(row.carveOutPercent) * 100,
      meta: { filterVariant: "range", filterLabel: "Carve-Out" },
      cell: ({ row }) => {
        const raw = row.original.carveOutPercent
        if (raw == null) return <span className="text-muted-foreground">{"\u2014"}</span>
        const pct = Number(raw) * 100
        return (
          <span className="text-right font-medium text-blue-600 dark:text-blue-400">
            {pct.toFixed(2)}%
          </span>
        )
      },
    },
    {
      id: "source",
      header: "Source",
      accessorFn: (row) => (row.source === "contract" ? "Contract" : "File"),
      meta: { filterVariant: "select", filterLabel: "Source" },
      cell: ({ row }) => {
        if (row.original.source === "contract") {
          return (
            <div
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-xs"
              title={row.original.contractName ?? undefined}
            >
              Contract
            </div>
          )
        }
        return (
          <div className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-green-100 dark:bg-green-900/50 text-green-700 dark:text-green-300 text-xs">
            File
          </div>
        )
      },
    },
    ...(onDelete
      ? [
          {
            id: "actions",
            header: "",
            meta: { filterVariant: "none" },
            cell: ({ row }) => {
              const busy = pendingDeleteId === row.original.id
              return (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Delete pricing row"
                  className="h-8 w-8 text-destructive hover:text-destructive"
                  onClick={(e) => {
                    e.stopPropagation()
                    onDelete(row.original)
                  }}
                  disabled={busy}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </Button>
              )
            },
          } satisfies ColumnDef<UnifiedPricingRow>,
        ]
      : []),
  ]
}
