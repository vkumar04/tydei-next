"use client"

import { usePurchaseOrder } from "@/hooks/use-purchase-orders"
import { POCreateDialog } from "./po-create-form"

export interface PODraftEditDialogProps {
  facilityId: string
  vendors: { id: string; name: string }[]
  orderId: string | null
  onClose: () => void
}

export function PODraftEditDialog({
  facilityId,
  vendors,
  orderId,
  onClose,
}: PODraftEditDialogProps) {
  const { data } = usePurchaseOrder(orderId ?? "")
  if (!orderId || !data || data.id !== orderId || data.status !== "draft") {
    return null
  }
  return (
    <POCreateDialog
      key={`${data.id}:${String(data.updatedAt)}`}
      facilityId={facilityId}
      vendors={vendors}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      draft={data}
    />
  )
}
