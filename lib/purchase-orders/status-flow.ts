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
