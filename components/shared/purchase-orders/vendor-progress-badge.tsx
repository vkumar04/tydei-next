import { Badge } from "@/components/ui/badge"
import {
  PO_VENDOR_PROGRESS_LABEL,
  poVendorProgress,
} from "@/lib/purchase-orders/status-flow"

export function VendorProgressBadge({
  status,
  acknowledgedAt,
  fulfillmentStatus,
}: {
  status: string
  acknowledgedAt: Date | string | null
  fulfillmentStatus: string | null
}) {
  const progress = poVendorProgress({ status, acknowledgedAt, fulfillmentStatus })
  if (!progress) return null
  return <Badge variant="outline">{PO_VENDOR_PROGRESS_LABEL[progress]}</Badge>
}
