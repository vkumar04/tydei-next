import type { Prisma } from "@/lib/generated/prisma/client"

export function contractOwnershipWhere(
  id: string,
  facilityId: string,
): Prisma.ContractWhereUniqueInput {
  return {
    id,
    OR: [
      { facilityId },
      { contractFacilities: { some: { facilityId } } },
    ],
  }
}

export function contractsOwnedByFacility(facilityId: string): Prisma.ContractWhereInput {
  return {
    OR: [
      { facilityId },
      { contractFacilities: { some: { facilityId } } },
    ],
  }
}

export function contractsOwnedByFacilities(facilityIds: string[]): Prisma.ContractWhereInput {
  return {
    OR: [
      { facilityId: { in: facilityIds } },
      { contractFacilities: { some: { facilityId: { in: facilityIds } } } },
    ],
  }
}

export type FacilityScope = "this" | "all" | "shared"

export function facilityScopeClause(
  scope: FacilityScope,
  facilityId: string,
  facilityIds?: string[],
): Prisma.ContractWhereInput {
  if (scope === "this") return contractsOwnedByFacility(facilityId)
  if (scope === "shared") {
    return {
      isMultiFacility: true,
      OR: [
        { facilityId },
        { contractFacilities: { some: { facilityId } } },
      ],
    }
  }
  if (!facilityIds) return contractsOwnedByFacility(facilityId)
  return contractsOwnedByFacilities(facilityIds)
}
