"use client"

import Link from "next/link"
import type { ColumnDef } from "@/components/shared/tables/table-features"
import type { Contract, Vendor, ProductCategory, Facility } from "@/lib/generated/prisma/client"
import {
  ArrowUpDown,
  HelpCircle,
  Eye,
  Pencil,
  Trash2,
} from "lucide-react"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import { contractStatusConfig } from "@/lib/constants"
import { effectiveContractStatus } from "@/lib/contracts/lifecycle-status"
import { StatusBadge } from "@/components/shared/badges/status-badge"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { displayContractNumber } from "@/lib/contracts/contract-number"

type ContractWithVendor = Contract & {
  vendor: Pick<Vendor, "id" | "name" | "logoUrl">
  productCategory: Pick<ProductCategory, "id" | "name"> | null
  facility: Pick<Facility, "id" | "name"> | null
  rebateEarned?: number
  rebateCollected?: number
  currentSpend?: number
  _count?: { contractFacilities?: number }
  contractFacilities?: { id: string }[]
}

const typeLabels: Record<string, string> = {
  usage: "Usage",
  pricing_only: "Pricing Only",
  capital: "Capital",
  service: "Service",
  tie_in: "Tie-In",
  grouped: "Grouped",
}

interface ColumnActions {
  onView: (id: string) => void
  onEdit?: (id: string) => void
  onDelete?: (contract: ContractWithVendor) => void
}

function SortableHeader({
  label,
  column,
  align = "left",
  tooltip,
  tooltipAriaLabel,
}: {
  label: string
  column: {
    getIsSorted: () => false | "asc" | "desc"
    toggleSorting: (desc?: boolean) => void
  }
  align?: "left" | "right"
  tooltip?: string
  tooltipAriaLabel?: string
}) {
  const sorted = column.getIsSorted()
  return (
    <span
      className={`inline-flex items-center gap-1 ${
        align === "right" ? "w-full justify-end" : ""
      }`}
    >
      <button
        type="button"
        onClick={() => column.toggleSorting(sorted === "asc")}
        className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
        aria-label={`Sort by ${label}`}
      >
        {label}
        <ArrowUpDown
          className={`h-3 w-3 ${
            sorted ? "text-foreground" : "text-muted-foreground/50"
          }`}
        />
      </button>
      {tooltip ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="inline-flex cursor-help items-center"
                onClick={(e) => e.stopPropagation()}
                aria-label={tooltipAriaLabel ?? `${label} help`}
              >
                <HelpCircle
                  className="h-3.5 w-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-[320px] p-3 text-xs">
              <p>{tooltip}</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
    </span>
  )
}

export function getContractColumns(
  actions: ColumnActions,
  options: { selectable?: boolean } = {}
): ColumnDef<ContractWithVendor>[] {
  const { selectable = false } = options

  const selectionColumn: ColumnDef<ContractWithVendor> = {
    id: "select",
    header: ({ table }) => (
      <Checkbox
        checked={
          table.getIsAllPageRowsSelected() ||
          (table.getIsSomePageRowsSelected() && "indeterminate")
        }
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
        aria-label="Select all"
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(!!v)}
        onClick={(e) => e.stopPropagation()}
        aria-label="Select row"
      />
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { filterVariant: "none" },
  }

  const columns: ColumnDef<ContractWithVendor>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader label="Contract Name" column={column} />
      ),
      enableSorting: true,
      cell: ({ row }) => (
        <Link
          href={`/dashboard/contracts/${row.original.id}`}
          className="block hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="font-semibold">{row.original.name}</div>
          <div className="text-xs text-muted-foreground">
            {displayContractNumber(row.original)}
          </div>
        </Link>
      ),
    },
    {
      accessorKey: "facility.name",
      header: ({ column }) => (
        <SortableHeader label="Facility" column={column} />
      ),
      accessorFn: (row) => row.facility?.name ?? "All Facilities",
      cell: ({ row }) => row.original.facility?.name ?? "All Facilities",
      enableSorting: true,
      meta: { filterVariant: "select" },
    },
    {
      accessorKey: "vendor.name",
      header: ({ column }) => (
        <SortableHeader label="Vendor" column={column} />
      ),
      accessorFn: (row) => row.vendor.name,
      enableSorting: true,
      meta: { filterVariant: "select" },
    },
    {
      id: "scope",
      header: "Scope",
      meta: { filterVariant: "select", filterLabel: "Scope" },
      accessorFn: (row) => {
        const facilityCount =
          row._count?.contractFacilities ?? row.contractFacilities?.length ?? 0
        return row.isGrouped
          ? "Grouped"
          : row.isMultiFacility
            ? "Multi-facility"
            : facilityCount > 1
              ? "Shared"
              : "Single"
      },
      cell: ({ row }) => {
        const c = row.original
        const facilityCount =
          c._count?.contractFacilities ?? c.contractFacilities?.length ?? 0
        const label = c.isGrouped
          ? "Grouped"
          : c.isMultiFacility
            ? "Multi-facility"
            : facilityCount > 1
              ? "Shared"
              : "Single"
        const variant: "default" | "secondary" | "outline" =
          label === "Grouped" || label === "Multi-facility"
            ? "default"
            : label === "Shared"
              ? "secondary"
              : "outline"
        return <Badge variant={variant}>{label}</Badge>
      },
    },
    {
      accessorKey: "contractType",
      header: "Type",
      meta: { filterVariant: "select", filterLabel: "Type" },
      accessorFn: (row) => typeLabels[row.contractType] || "Usage",
      cell: ({ row }) => (
        <Badge variant="outline">
          {typeLabels[row.original.contractType] || "Usage"}
        </Badge>
      ),
    },
    {
      accessorKey: "status",
      header: ({ column }) => (
        <SortableHeader label="Status" column={column} />
      ),
      enableSorting: true,
      meta: { filterVariant: "select" },
      accessorFn: (row) => effectiveContractStatus(row),
      cell: ({ row }) => (
        <StatusBadge
          status={effectiveContractStatus(row.original)}
          config={contractStatusConfig}
        />
      ),
    },
    {
      accessorKey: "effectiveDate",
      header: ({ column }) => (
        <SortableHeader label="Effective" column={column} />
      ),
      enableSorting: true,
      meta: { filterVariant: "none" },
      cell: ({ row }) => formatCalendarDate(row.original.effectiveDate),
    },
    {
      accessorKey: "expirationDate",
      header: ({ column }) => (
        <SortableHeader label="Expires" column={column} />
      ),
      enableSorting: true,
      meta: { filterVariant: "none" },
      cell: ({ row }) => formatCalendarDate(row.original.expirationDate),
    },
    {
      accessorKey: "totalValue",
      header: ({ column }) => (
        <SortableHeader label="Total Value" column={column} align="right" />
      ),
      meta: { filterVariant: "range", filterLabel: "Total Value" },
      accessorFn: (row) => Number(row.totalValue),
      enableSorting: true,
      cell: ({ row }) => (
        <div className="text-right font-medium">
          {formatCurrency(Number(row.original.totalValue))}
        </div>
      ),
    },
    {
      id: "currentSpend",
      accessorFn: (row) => row.currentSpend ?? 0,
      meta: { filterVariant: "range", filterLabel: "Spend (Last 12 Months)" },
      header: ({ column }) => (
        <SortableHeader
          label="Spend (Last 12 Months)"
          column={column}
          align="right"
          tooltip="Trailing 12 months of the contract's spend at every participating facility: ContractPeriod rollups when present, otherwise COG lines matched to this contract, otherwise the vendor's spend in the contract's categories (purchases matched to another contract are left out). The same figure as the contract header."
          tooltipAriaLabel="Spend (Last 12 Months) help"
        />
      ),
      enableSorting: true,
      cell: ({ row }) => {
        const value = row.original.currentSpend
        return (
          <div className="text-right font-medium text-muted-foreground">
            {value !== undefined ? formatCurrency(value) : "—"}
          </div>
        )
      },
    },
    {
      id: "rebateEarned",
      accessorFn: (row) => Number(row.rebateEarned ?? 0),
      meta: { filterVariant: "range", filterLabel: "Rebate Earned (Lifetime)" },
      header: ({ column }) => (
        <SortableHeader
          label="Rebate Earned (Lifetime)"
          column={column}
          align="right"
          tooltip="Earned across every closed rebate period on this contract (Charles iMessage 2026-04-20 N13). 'Closed' means the period's end date has passed. Contract detail still shows a YTD card for compliance."
          tooltipAriaLabel="Rebate Earned (Lifetime) help"
        />
      ),
      enableSorting: true,
      cell: ({ row }) => {
        const value = Number(row.original.rebateEarned ?? 0)
        return (
          <div className="text-right font-medium text-green-600 dark:text-green-400">
            {formatCurrency(value)}
          </div>
        )
      },
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <TableActionMenu
          stopPropagation
          triggerSize="icon"
          triggerClassName="h-8 w-8"
          actions={[
            {
              label: "View Details",
              icon: Eye,
              onClick: () => actions.onView(row.original.id),
            },
            ...(actions.onEdit
              ? [
                  {
                    label: "Edit",
                    icon: Pencil,
                    onClick: () => actions.onEdit?.(row.original.id),
                  },
                ]
              : []),
            ...(actions.onDelete
              ? [
                  {
                    label: "Delete",
                    icon: Trash2,
                    variant: "destructive" as const,
                    separatorBefore: true,
                    onClick: () => actions.onDelete?.(row.original),
                  },
                ]
              : []),
          ]}
        />
      ),
    },
  ]

  return selectable ? [selectionColumn, ...columns] : columns
}
