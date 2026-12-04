import type { POStatus } from "@/lib/generated/prisma/client"

export const PO_STATUS_FLOW: Record<POStatus, POStatus[]> = {
  draft: ["pending", "sent", "cancelled"],
  pending: ["approved", "cancelled"],
  approved: ["sent", "cancelled"],
  sent: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
}

export const PO_STATUSES = Object.keys(PO_STATUS_FLOW) as POStatus[]

export function isPOStatus(value: string): value is POStatus {
  return value in PO_STATUS_FLOW
}

export function canTransitionPOStatus(from: POStatus, to: POStatus): boolean {
  return PO_STATUS_FLOW[from]?.includes(to) ?? false
}

export const PO_COMMITTED_STATUSES = [
  "approved",
  "sent",
  "completed",
] as const satisfies readonly POStatus[]

export function isPOCommitted(status: string): boolean {
  return (PO_COMMITTED_STATUSES as readonly string[]).includes(status)
}

export const PO_STATS_STATUSES = [
  "draft",
  "pending",
  "approved",
  "sent",
  "completed",
] as const satisfies readonly POStatus[]

export const PO_REBATE_STATUSES = [
  "pending",
  "approved",
  "sent",
  "completed",
] as const satisfies readonly POStatus[]

export const PO_STATUS_ACTION_LABEL: Record<POStatus, string> = {
  draft: "Move to Draft",
  pending: "Submit for Approval",
  approved: "Approve",
  sent: "Send to Vendor",
  completed: "Mark Completed",
  cancelled: "Cancel PO",
}

export interface POStatusConfirmation {
  title: string
  description: string
  confirmLabel: string
  destructive: boolean
}

export const PO_STATUS_CONFIRMATION: Partial<
  Record<POStatus, POStatusConfirmation>
> = {
  cancelled: {
    title: "Cancel this purchase order?",
    description:
      "A cancelled purchase order cannot be reopened and stops counting toward spend and compliance.",
    confirmLabel: "Cancel PO",
    destructive: true,
  },
  completed: {
    title: "Mark this purchase order completed?",
    description:
      "A completed purchase order is final and its status cannot be changed afterwards.",
    confirmLabel: "Mark Completed",
    destructive: false,
  },
}

export type POVendorProgress =
  | "awaiting_acknowledgement"
  | "acknowledged"
  | "partially_fulfilled"
  | "fulfilled"

export interface POVendorState {
  status: string
  acknowledgedAt: Date | string | null
  fulfillmentStatus: string | null
}

export const PO_VENDOR_ACTIONABLE_STATUS = "sent" satisfies POStatus

export function poVendorProgress(po: POVendorState): POVendorProgress | null {
  if (po.fulfillmentStatus === "fulfilled") return "fulfilled"
  if (po.fulfillmentStatus === "partial") return "partially_fulfilled"
  if (po.acknowledgedAt) return "acknowledged"
  if (po.status === PO_VENDOR_ACTIONABLE_STATUS) return "awaiting_acknowledgement"
  return null
}

export const PO_VENDOR_PROGRESS_LABEL: Record<POVendorProgress, string> = {
  awaiting_acknowledgement: "Awaiting vendor",
  acknowledged: "Acknowledged",
  partially_fulfilled: "Partially fulfilled",
  fulfilled: "Fulfilled",
}

export function canVendorAcknowledge(po: POVendorState): boolean {
  return po.status === PO_VENDOR_ACTIONABLE_STATUS && !po.acknowledgedAt
}

export function canVendorFulfil(po: POVendorState): boolean {
  return po.status === PO_VENDOR_ACTIONABLE_STATUS && !!po.acknowledgedAt
}

export function fulfillmentStatusFor(
  lines: readonly { quantity: number; quantityFulfilled: number }[],
): "partial" | "fulfilled" | null {
  if (lines.length === 0) return null
  const shippedAny = lines.some((l) => l.quantityFulfilled > 0)
  if (!shippedAny) return null
  return lines.every((l) => l.quantityFulfilled >= l.quantity) ? "fulfilled" : "partial"
}
