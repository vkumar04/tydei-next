import type { Prisma } from "@/lib/generated/prisma/client"

export function vendorOwnershipWhere(vendorId: string): Prisma.ContractWhereInput {
  return { OR: [{ vendorId }, { additionalVendorIds: { has: vendorId } }] }
}

export function contractDivisionVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput | undefined {
  if (divisionIds === undefined) return undefined
  const branches: Prisma.ContractWhereInput[] = [
    { vendorDivisionId: null },
    { vendorId: { not: vendorId } },
  ]
  if (divisionIds.length > 0) {
    branches.splice(1, 0, { vendorDivisionId: { in: divisionIds } })
  }
  return { OR: branches }
}

export function contractsOwnedByVendor(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  const ownership = vendorOwnershipWhere(vendorId)
  const division = contractDivisionVisibleWhere(vendorId, divisionIds)
  if (!division) return ownership
  return { AND: [ownership, division] }
}

export function scopeContractWhereToFacility(
  base: Prisma.ContractWhereInput,
  facilityId?: string,
): Prisma.ContractWhereInput {
  if (!facilityId || facilityId === "all") return base
  return { AND: [base, { facilityId }] }
}

export function contractOwnershipWhereVendor(
  id: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.ContractWhereInput {
  return { AND: [{ id }, contractsOwnedByVendor(vendorId, divisionIds)] }
}

export function pendingContractDivisionVisibleWhere(
  divisionIds: string[] | undefined,
): Prisma.PendingContractWhereInput {
  if (divisionIds === undefined) return {}
  if (divisionIds.length === 0) return { vendorDivisionId: null }
  return {
    OR: [{ vendorDivisionId: null }, { vendorDivisionId: { in: divisionIds } }],
  }
}

export function optionalContractVisibleWhere(
  vendorId: string,
  divisionIds: string[] | undefined,
): { OR?: [{ contractId: null }, { contract: Prisma.ContractWhereInput }] } {
  if (divisionIds === undefined) return {}
  return {
    OR: [{ contractId: null }, { contract: contractsOwnedByVendor(vendorId, divisionIds) }],
  }
}
