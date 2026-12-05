"use client"

import Link from "next/link"
import type { ColumnDef } from "@/components/shared/tables/table-features"
import type { Contract, Facility, ProductCategory } from "@/lib/generated/prisma/client"
import { Eye, FileText, Building2, Trash2, Lock } from "lucide-react"
import { formatCurrency, formatDate, formatCalendarDate } from "@/lib/formatting"
import { contractStatusConfig } from "@/lib/constants"
import { displayContractStatus } from "@/lib/contracts/lifecycle-status"
import { StatusBadge } from "@/components/shared/badges/status-badge"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { displayContractNumber } from "@/lib/contracts/contract-number"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

export const RESTRICTED_CONTRACT_TOOLTIP = "Managed by the primary vendor"

export type ContractWithFacility = Pick<
  Contract,
  "id" | "name" | "contractNumber" | "contractType" | "status"
> & {
  effectiveDate: Date | null
  expirationDate: Date | null
  totalValue: Contract["totalValue"] | number | string | null
  facility: Pick<Facility, "id" | "name"> | null
  productCategory: Pick<ProductCategory, "id" | "name"> | null
  pendingStatus?: string
  lastActionAt?: Date | null
  financialsRestricted?: boolean
}

export function vendorContractHref(
  row: Pick<ContractWithFacility, "id" | "pendingStatus" | "financialsRestricted">,
): string | null {
  if (row.financialsRestricted) return null
  if (row.pendingStatus !== undefined) {
    return `/vendor/contracts/pending/${row.id}/edit`
  }
  return `/vendor/contracts/${row.id}`
}

export function getVendorContractColumns(
  onView: (id: string) => void,
  onDelete?: (row: { id: string; name: string }) => void
): ColumnDef<ContractWithFacility>[] {
  return [
    {
      accessorKey: "name",
      header: "Contract Name",
      meta: { filterVariant: "text", filterLabel: "Name" },
      cell: ({ row }) => {
        const href = vendorContractHref(row.original)
        const body = (
          <div>
            <p className="flex items-center gap-1.5 font-medium">
              {href ? (
                <Link
                  href={href}
                  className="hover:underline"
                  onClick={(e) => e.stopPropagation()}
                >
                  {row.original.name}
                </Link>
              ) : (
                row.original.name
              )}
              {row.original.financialsRestricted && (
                <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              )}
            </p>
            {displayContractNumber(row.original) && (
              <p className="text-xs text-muted-foreground">
                {displayContractNumber(row.original)}
              </p>
            )}
          </div>
        )
        if (!row.original.financialsRestricted) return body
        return (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <div title={RESTRICTED_CONTRACT_TOOLTIP}>{body}</div>
              </TooltipTrigger>
              <TooltipContent>{RESTRICTED_CONTRACT_TOOLTIP}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )
      },
    },
    {
      accessorKey: "facility.name",
      header: "Facility",
      meta: { filterVariant: "select", filterLabel: "Facility" },
      accessorFn: (row) => row.facility?.name ?? "N/A",
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-muted-foreground" />
          {row.original.facility?.name ?? "N/A"}
        </div>
      ),
    },
    {
      accessorKey: "contractType",
      header: "Type",
      meta: { filterVariant: "select", filterLabel: "Type" },
      cell: ({ row }) => (
        <span className="capitalize">{row.original.contractType.replace("_", " ")}</span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      meta: { filterVariant: "select", filterLabel: "Status" },
      accessorFn: (row) => displayContractStatus(row),
      cell: ({ row }) => (
        <StatusBadge
          status={displayContractStatus(row.original)}
          config={contractStatusConfig}
        />
      ),
    },
    {
      accessorKey: "lastActionAt",
      header: "Last Action",
      meta: { filterVariant: "none" },
      cell: ({ row }) => formatDate(row.original.lastActionAt),
    },
    {
      accessorKey: "expirationDate",
      header: "End Date",
      meta: { filterVariant: "none" },
      cell: ({ row }) => formatCalendarDate(row.original.expirationDate),
    },
    {
      accessorKey: "totalValue",
      header: "Value",
      meta: { filterVariant: "range", filterLabel: "Value" },
      accessorFn: (row) => (row.financialsRestricted ? null : Number(row.totalValue)),
      cell: ({ row }) =>
        row.original.financialsRestricted || row.original.totalValue === null
          ? "—"
          : formatCurrency(Number(row.original.totalValue)),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { filterVariant: "none" },
      cell: ({ row }) => {
        if (row.original.financialsRestricted) {
          return (
            <div className="text-right">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-disabled="true"
                      aria-label={RESTRICTED_CONTRACT_TOOLTIP}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex h-8 w-8 cursor-not-allowed items-center justify-center rounded-md text-muted-foreground"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{RESTRICTED_CONTRACT_TOOLTIP}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          )
        }
        const deletable =
          onDelete !== undefined &&
          row.original.pendingStatus !== undefined &&
          row.original.pendingStatus !== "approved"
        return (
          <div className="text-right">
            <TableActionMenu
              stopPropagation
              triggerSize="sm"
              label="Actions"
              actions={[
                {
                  label: "View Details",
                  icon: Eye,
                  onClick: () => onView(row.original.id),
                },
                {
                  label: "Download PDF",
                  icon: FileText,
                  onClick: () => onView(row.original.id),
                },
                ...(deletable
                  ? [
                      {
                        label: "Delete",
                        icon: Trash2,
                        variant: "destructive" as const,
                        separatorBefore: true,
                        onClick: () =>
                          onDelete?.({
                            id: row.original.id,
                            name: row.original.name,
                          }),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )
      },
    },
  ]
}
