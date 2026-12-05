"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { Building2, CheckCircle, XCircle } from "lucide-react"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { Pencil, Sparkles, Trash2, Users } from "lucide-react"
import type { AdminFacilityRow } from "@/lib/actions/admin/facilities"
import { formatDate } from "@/lib/formatting"
import { FACILITY_STATUS_LABELS, facilityStatusLabel } from "@/lib/validators/admin"

const STATUS_TITLES: Record<string, string> = {
  [FACILITY_STATUS_LABELS.active]:
    "The facility can sign in. Billing never overrides an admin's suspension.",
  [FACILITY_STATUS_LABELS.inactive]: "An administrator suspended this facility.",
  [FACILITY_STATUS_LABELS.pending]: "An administrator marked this facility as pending setup.",
  [FACILITY_STATUS_LABELS.billing_suspended]:
    "Stripe ended the subscription. A new active subscription restores access, or set it back to Active.",
}

export function getFacilityColumns(
  onEdit: (facility: AdminFacilityRow) => void,
  onDelete: (facility: AdminFacilityRow) => void,
  onManageUsers: (facility: AdminFacilityRow) => void,
  onAICredits?: (facility: AdminFacilityRow) => void,
): ColumnDef<AdminFacilityRow>[] {
  return [
    {
      accessorKey: "name",
      header: "Facility",
      meta: { filterVariant: "text", filterLabel: "Facility" },
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="font-medium">{row.original.name}</span>
        </div>
      ),
    },
    {
      id: "location",
      header: "Location",
      meta: { filterVariant: "text", filterLabel: "Location" },
      accessorFn: (row) => {
        const { city, state } = row
        return city && state ? `${city}, ${state}` : (city ?? state ?? "")
      },
      cell: ({ row }) => {
        const { city, state } = row.original
        return (
          <span className="text-muted-foreground">
            {city && state ? `${city}, ${state}` : city ?? state ?? "\u2014"}
          </span>
        )
      },
    },
    {
      id: "status",
      accessorFn: (f) => facilityStatusLabel(f.status),
      header: "Status",
      meta: { filterVariant: "select" },
      cell: ({ getValue }) => {
        const label = getValue<string>()
        return label === FACILITY_STATUS_LABELS.active ? (
          <Badge variant="default" title={STATUS_TITLES[label]}>
            <CheckCircle className="mr-1 h-3 w-3" /> {label}
          </Badge>
        ) : (
          <Badge variant="secondary" title={STATUS_TITLES[label]}>
            <XCircle className="mr-1 h-3 w-3" /> {label}
          </Badge>
        )
      },
    },
    {
      accessorKey: "userCount",
      header: () => <div className="text-right">Users</div>,
      meta: { filterVariant: "range", filterLabel: "Users" },
      cell: ({ row }) => <div className="text-right">{row.original.userCount}</div>,
    },
    {
      accessorKey: "contractCount",
      header: () => <div className="text-right">Contracts</div>,
      meta: { filterVariant: "range", filterLabel: "Contracts" },
      cell: ({ row }) => <div className="text-right">{row.original.contractCount}</div>,
    },
    {
      accessorKey: "createdAt",
      header: () => <div className="text-right">Created</div>,
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <div className="text-right text-muted-foreground">
          {formatDate(row.original.createdAt)}
        </div>
      ),
    },
    {
      id: "actions",
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <TableActionMenu
          actions={[
            { label: "Edit", icon: Pencil, onClick: () => onEdit(row.original) },
            { label: "Manage Users", icon: Users, onClick: () => onManageUsers(row.original) },
            ...(onAICredits
              ? [{ label: "AI usage tier", icon: Sparkles, onClick: () => onAICredits(row.original) }]
              : []),
            { label: "Delete", icon: Trash2, onClick: () => onDelete(row.original), variant: "destructive" },
          ]}
        />
      ),
    },
  ]
}
