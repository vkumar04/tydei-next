"use server"

import { cache } from "react"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { requireAuth } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"

export type ContractScope =
  | { kind: "facility"; facilityId: string; cogScopeFacilityIds: string[] }
  | {
      kind: "vendor"
      vendorId: string
      divisionIds: string[] | undefined
      cogScopeFacilityIds: string[]
    }

const _requireContractScopeCached = cache(_requireContractScopeImpl)

export async function requireContractScope(
  contractId: string,
): Promise<ContractScope> {
  return _requireContractScopeCached(contractId)
}

async function _requireContractScopeImpl(
  contractId: string,
): Promise<ContractScope> {
  const session = await requireAuth()

  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    include: { organization: { include: { facility: true, vendor: true } } },
  })

  const facility = member?.organization?.facility
  const vendor = member?.organization?.vendor

  if (facility && vendor) {
    throw new Error(
      "Ambiguous membership: user has both facility and vendor scope",
    )
  }

  if (vendor) {
    const divisionIds = await callerVendorDivisionIds(session.user.id, vendor.id)
    const contract = await prisma.contract.findFirst({
      where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
      select: { facilityId: true },
    })
    if (!contract?.facilityId) {
      throw new Error("Contract not found or not accessible")
    }
    return {
      kind: "vendor",
      vendorId: vendor.id,
      divisionIds,
      cogScopeFacilityIds: [contract.facilityId],
    }
  }

  if (facility) {
    const contract = await prisma.contract.findFirst({
      where: contractOwnershipWhere(contractId, facility.id),
      select: {
        facilityId: true,
        contractFacilities: { select: { facilityId: true } },
      },
    })
    if (!contract) {
      throw new Error("Contract not found or not accessible")
    }
    const facilityIds = new Set<string>()
    if (contract.facilityId) facilityIds.add(contract.facilityId)
    for (const cf of contract.contractFacilities) {
      facilityIds.add(cf.facilityId)
    }
    if (facilityIds.size === 0) {
      facilityIds.add(facility.id)
    }
    return {
      kind: "facility",
      facilityId: facility.id,
      cogScopeFacilityIds: Array.from(facilityIds),
    }
  }

  throw new Error("No facility or vendor membership for this user")
}
