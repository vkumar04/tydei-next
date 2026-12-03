"use client"

import type { POStatus } from "@/lib/generated/prisma/client"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { PO_STATUS_CONFIRMATION } from "@/lib/purchase-orders/status-flow"

export interface PendingPOStatusChange {
  id: string
  poNumber: string
  status: POStatus
}

export function needsPOStatusConfirmation(status: POStatus): boolean {
  return PO_STATUS_CONFIRMATION[status] !== undefined
}

export interface POStatusConfirmDialogProps {
  pending: PendingPOStatusChange | null
  onCancel: () => void
  onConfirm: (change: PendingPOStatusChange) => void
}

export function POStatusConfirmDialog({
  pending,
  onCancel,
  onConfirm,
}: POStatusConfirmDialogProps) {
  const copy = pending ? PO_STATUS_CONFIRMATION[pending.status] : undefined
  return (
    <AlertDialog
      open={pending !== null && copy !== undefined}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {pending?.poNumber}: {copy?.description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep as is</AlertDialogCancel>
          <AlertDialogAction
            className={
              copy?.destructive
                ? "bg-destructive text-white hover:bg-destructive/90"
                : undefined
            }
            onClick={() => {
              if (pending) onConfirm(pending)
            }}
          >
            {copy?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
