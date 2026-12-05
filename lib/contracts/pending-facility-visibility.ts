import type { Prisma } from "@/lib/generated/prisma/client"

export const FACILITY_HIDDEN_PENDING_STATUSES = ["draft"] as const

export function facilityVisiblePendingContractWhere(
  facilityId: string,
): Prisma.PendingContractWhereInput {
  return {
    AND: [
      { facilityId },
      { status: { notIn: [...FACILITY_HIDDEN_PENDING_STATUSES] } },
    ],
  }
}

export function isFacilityVisiblePendingStatus(status: string): boolean {
  return !(FACILITY_HIDDEN_PENDING_STATUSES as readonly string[]).includes(status)
}
