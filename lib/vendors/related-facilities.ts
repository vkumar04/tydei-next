import type { Prisma } from "@/lib/generated/prisma/client"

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
      { pendingContracts: { some: { vendorId } } },
      { connections: { some: { vendorId, status: "accepted" } } },
    ],
  }
}
