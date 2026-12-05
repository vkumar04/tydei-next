import type { Prisma } from "@/lib/generated/prisma/client"
import { FACILITY_HIDDEN_PENDING_STATUSES } from "@/lib/contracts/pending-facility-visibility"

export function vendorRelatedFacilityWhere(
  vendorId: string,
): Prisma.FacilityWhereInput {
  return {
    OR: [
      {
        contracts: {
          some: {
            OR: [
              { vendorId },
              { additionalVendorIds: { has: vendorId } },
            ],
          },
        },
      },
      { cogRecords: { some: { vendorId } } },
      {
        pendingContracts: {
          some: { vendorId, status: { notIn: [...FACILITY_HIDDEN_PENDING_STATUSES] } },
        },
      },
      { connections: { some: { vendorId, status: "accepted" } } },
    ],
  }
}
