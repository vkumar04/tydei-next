"use client"

import { placeholderKeys } from "@/lib/utils/keyed-list"
import { useRouter } from "next/navigation"
import { useCanMutate } from "@/components/shared/auth/access-context"
import {
  Building2,
  Calendar,
  CheckCircle2,
  Eye,
  FileText,
  MoreHorizontal,
  Package,
  Send,
  XCircle,
  type LucideIcon,
} from "lucide-react"
import type { POStatus } from "@/lib/generated/prisma/client"
import {
  PO_STATUS_ACTION_LABEL,
  PO_STATUS_FLOW,
  isPOStatus,
} from "@/lib/purchase-orders/status-flow"
import { itemCountLabel, poContractLabel } from "@/lib/purchase-orders/labels"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/shared/badges/status-badge"
import { VendorProgressBadge } from "@/components/shared/purchase-orders/vendor-progress-badge"
import { poStatusConfig } from "@/lib/constants"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"

const STATUS_ACTION_ICON: Record<POStatus, LucideIcon> = {
  draft: FileText,
  pending: FileText,
  approved: CheckCircle2,
  sent: Send,
  completed: CheckCircle2,
  cancelled: XCircle,
}

export interface POTableRow {
  id: string
  poNumber: string
  vendor: { name: string }
  contract: { name: string } | null
  isOffContract: boolean
  orderDate: Date | string
  totalCost: unknown
  status: string
  acknowledgedAt?: Date | string | null
  fulfillmentStatus?: string | null
  _count: { lineItems: number }
}

export interface POTableProps {
  orders: POTableRow[]
  isLoading: boolean
  onUpdateStatus: (po: POTableRow, status: POStatus) => void
  onEditDraft: (po: POTableRow) => void
}

export function POTable({
  orders,
  isLoading,
  onUpdateStatus,
  onEditDraft,
}: POTableProps) {
  const router = useRouter()
  const canMutate = useCanMutate()

  if (isLoading) {
    return (
      <div className="space-y-3">
        {placeholderKeys(5).map((k) => (
          <Skeleton key={k} className="h-12 w-full" />
        ))}
      </div>
    )
  }

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm text-muted-foreground">
          No purchase orders match the current filters.
        </p>
      </div>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>PO ID</TableHead>
          <TableHead>Vendor</TableHead>
          <TableHead>Contract</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Created</TableHead>
          <TableHead>Items</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="w-[80px]">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((po) => (
          <TableRow key={po.id}>
            <TableCell className="font-medium">{po.poNumber}</TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-muted-foreground" />
                {po.vendor.name}
              </div>
            </TableCell>
            <TableCell>
              {po.isOffContract ? (
                <span className="text-xs uppercase tracking-wider text-muted-foreground">
                  Off-contract
                </span>
              ) : (
                <span className="text-sm">{poContractLabel(po)}</span>
              )}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap items-center gap-1">
                <StatusBadge status={po.status} config={poStatusConfig} />
                <VendorProgressBadge
                  status={po.status}
                  acknowledgedAt={po.acknowledgedAt ?? null}
                  fulfillmentStatus={po.fulfillmentStatus ?? null}
                />
              </div>
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                {formatCalendarDate(po.orderDate)}
              </div>
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-muted-foreground" />
                {itemCountLabel(po._count.lineItems)}
              </div>
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums">
              {formatCurrency(Number(po.totalCost ?? 0), true)}
            </TableCell>
            <TableCell>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Actions for ${po.poNumber}`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() =>
                      router.push(`/dashboard/purchase-orders/${po.id}`)
                    }
                  >
                    <Eye className="mr-2 h-4 w-4" />
                    View Details
                  </DropdownMenuItem>
                  {canMutate && po.status === "draft" && (
                    <DropdownMenuItem onClick={() => onEditDraft(po)}>
                      <FileText className="mr-2 h-4 w-4" />
                      Edit Draft
                    </DropdownMenuItem>
                  )}
                  {(canMutate && isPOStatus(po.status) ? PO_STATUS_FLOW[po.status] : []).map(
                    (next) => {
                      const Icon = STATUS_ACTION_ICON[next]
                      return (
                        <DropdownMenuItem
                          key={next}
                          onClick={() => onUpdateStatus(po, next)}
                          className={
                            next === "cancelled" ? "text-destructive" : undefined
                          }
                        >
                          <Icon className="mr-2 h-4 w-4" />
                          {PO_STATUS_ACTION_LABEL[next]}
                        </DropdownMenuItem>
                      )
                    },
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
