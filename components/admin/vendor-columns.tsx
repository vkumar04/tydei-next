"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { Building2, CheckCircle, XCircle } from "lucide-react"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { Layers, Pencil, RefreshCw, Sparkles, Trash2, Users } from "lucide-react"
import type { AdminVendorRow } from "@/lib/actions/admin/vendors"
import { formatDate } from "@/lib/formatting"

export function getAdminVendorColumns(
  onEdit: (vendor: AdminVendorRow) => void,
  onDelete: (vendor: AdminVendorRow) => void,
  onManageUsers: (vendor: AdminVendorRow) => void,
  onRematchCog?: (vendor: AdminVendorRow) => void,
  onAICredits?: (vendor: AdminVendorRow) => void,
  onManageDivisions?: (vendor: AdminVendorRow) => void,
): ColumnDef<AdminVendorRow>[] {
  return [
    {
      accessorKey: "name",
      header: "Vendor",
      meta: { filterVariant: "text", filterLabel: "Vendor" },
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
      id: "tier",
      accessorFn: (v) => (v.tier === "premium" ? "Premium" : "Standard"),
      header: "Tier",
      meta: { filterVariant: "select" },
      cell: ({ getValue }) => {
        const label = getValue<string>()
        return (
          <Badge
            variant={label === "Premium" ? "default" : "outline"}
            title="Set in the vendor's Edit dialog."
          >
            {label}
          </Badge>
        )
      },
    },
    {
      id: "status",
      accessorFn: (v) =>
        v.status !== "active"
          ? "Inactive"
          : v.canHaveUsers
            ? "Onboarded"
            : "Catalog only",
      header: "Status",
      meta: { filterVariant: "select" },
      cell: ({ getValue }) => {
        const label = getValue<string>()
        if (label === "Inactive") {
          return (
            <Badge variant="secondary">
              <XCircle className="mr-1 h-3 w-3" /> Inactive
            </Badge>
          )
        }
        return label === "Onboarded" ? (
          <Badge variant="default">
            <CheckCircle className="mr-1 h-3 w-3" /> Onboarded
          </Badge>
        ) : (
          <Badge variant="outline" title="Created from an imported file — no organization, so it has no users and nobody can sign in.">
            Catalog only
          </Badge>
        )
      },
    },
    {
      accessorKey: "userCount",
      header: () => <div className="text-right">Users</div>,
      meta: { filterVariant: "range", filterLabel: "Users" },
      cell: ({ row }) => (
        <div className="text-right">{row.original.userCount}</div>
      ),
    },
    {
      accessorKey: "divisionCount",
      header: () => <div className="text-right">Divisions</div>,
      meta: { filterVariant: "range", filterLabel: "Divisions" },
      cell: ({ row }) => (
        <div className="text-right">{row.original.divisionCount}</div>
      ),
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
            ...(onManageDivisions
              ? [
                  {
                    label: "Manage divisions",
                    icon: Layers,
                    onClick: () => onManageDivisions(row.original),
                  },
                ]
              : []),
            ...(onRematchCog
              ? [
                  {
                    label: "Re-match vendor COG",
                    icon: RefreshCw,
                    onClick: () => onRematchCog(row.original),
                  },
                ]
              : []),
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
