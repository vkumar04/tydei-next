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
