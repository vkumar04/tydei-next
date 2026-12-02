"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { getCallerFacilityIds } from "@/lib/actions/facility-assignment"
import { healthSystemFacilityIds } from "@/lib/contracts/health-system-facilities"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import { serialize } from "@/lib/serialize"

export interface FacilityOption {
  id: string
  name: string
}

export async function getFacilities(
  options: { contractId?: string } = {},
): Promise<FacilityOption[]> {
  const { facility } = await requireFacility()
  const [healthSystem, assigned] = await Promise.all([
    healthSystemFacilityIds(facility),
    getCallerFacilityIds(),
  ])
  const linkable = assigned.filter((id) => healthSystem.has(id))

  let alreadyLinked: string[] = []
  if (options.contractId) {
    const contract = await prisma.contract.findFirst({
      where: contractOwnershipWhere(options.contractId, facility.id),
      select: { facilityId: true, contractFacilities: { select: { facilityId: true } } },
    })
    if (contract) alreadyLinked = contractParticipatingFacilityIds(contract)
  }

  const facilities = await prisma.facility.findMany({
    where: {
      OR: [
        { status: "active", id: { in: linkable } },
        ...(alreadyLinked.length > 0 ? [{ id: { in: alreadyLinked } }] : []),
      ],
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })

  return serialize(facilities)
}
