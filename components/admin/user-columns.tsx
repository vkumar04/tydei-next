"use client"

import type { ColumnDef } from "@/components/shared/tables/table-features"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { TableActionMenu } from "@/components/shared/tables/table-action-menu"
import { Pencil, Trash2, UserCheck, UserX } from "lucide-react"
import { formatDate } from "@/lib/formatting"
import type { AdminUserRow } from "@/lib/actions/admin/users"

const typeBadgeVariant: Record<AdminUserRow["userType"], "default" | "secondary" | "outline"> = {
  operator: "default",
  facility: "secondary",
  vendor: "outline",
}

const tierBadgeVariant: Record<NonNullable<AdminUserRow["accessTier"]>, "default" | "secondary" | "outline"> = {
  super: "default",
  advanced: "secondary",
  user: "outline",
}

export function getUserColumns(
  onEdit: (user: AdminUserRow) => void,
  onDelete: (user: AdminUserRow) => void,
  onToggleActive: (user: AdminUserRow) => void,
): ColumnDef<AdminUserRow>[] {
  return [
    {
      accessorKey: "name",
      header: "User",
      meta: { filterVariant: "text", filterLabel: "User" },
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <Avatar className="h-9 w-9">
            <AvatarImage src={row.original.image ?? undefined} />
            <AvatarFallback className="bg-primary/10 text-primary text-xs">
              {row.original.name
                .split(" ")
                .map((n) => n[0])
                .join("")
                .toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div>
            <p className="font-medium">{row.original.name}</p>
            <p className="text-xs text-muted-foreground">{row.original.email}</p>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "userType",
      header: "Portal",
      meta: { filterVariant: "select", filterLabel: "Portal" },
      cell: ({ row }) => (
        <Badge variant={typeBadgeVariant[row.original.userType] ?? "outline"} className="capitalize">
          {row.original.userType}
        </Badge>
      ),
    },
    {
      id: "accessTier",
      header: "Access tier",
      accessorFn: (row) => (row.role === "admin" ? "platform" : (row.accessTier ?? "none")),
      meta: { filterVariant: "select", filterLabel: "Access tier" },
      cell: ({ row }) => {
        if (row.original.role === "admin") {
          return <span className="text-xs text-muted-foreground">Platform-wide</span>
        }
        const tier = row.original.accessTier
        if (!tier) {
          return <span className="text-xs text-muted-foreground">No membership</span>
        }
        return (
          <Badge variant={tierBadgeVariant[tier]} className="capitalize">
            {tier}
          </Badge>
        )
      },
    },
    { accessorKey: "organizationName", header: "Organization", meta: { filterVariant: "select" } },
    {
      accessorKey: "lastLoginAt",
      header: "Last Login",
      meta: { filterVariant: "none" },
      cell: ({ row }) => {
        const value = row.original.lastLoginAt
        return (
          <span className="text-muted-foreground">
            {value ? formatDate(value) : "Never"}
          </span>
        )
      },
    },
    {
      id: "actions",
      meta: { filterVariant: "none" },
      cell: ({ row }) => (
        <TableActionMenu
          actions={[
            { label: "Edit", icon: Pencil, onClick: () => onEdit(row.original) },
            {
              label: row.original.deactivatedAt ? "Reactivate" : "Deactivate",
              icon: row.original.deactivatedAt ? UserCheck : UserX,
              onClick: () => onToggleActive(row.original),
            },
            { label: "Delete", icon: Trash2, onClick: () => onDelete(row.original), variant: "destructive" },
          ]}
        />
      ),
    },
  ]
}
