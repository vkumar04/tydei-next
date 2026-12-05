"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { facilityVisiblePendingContractWhere } from "@/lib/contracts/pending-facility-visibility"
import {
  mapPendingStatus,
  type MergedContract,
} from "@/lib/contracts/merged-contract"

export async function getMergedContracts(options?: {
  facilityFilter?: string | null
}) {
  const { facility } = await requireFacility()
  const facilityFilter = options?.facilityFilter ?? null

  const systemWhere: Prisma.ContractWhereInput = {
    AND: [
      contractsOwnedByFacility(facility.id),
      ...(facilityFilter
        ? [
            {
              OR: [
                { facilityId: facilityFilter },
                { contractFacilities: { some: { facilityId: facilityFilter } } },
              ],
            },
          ]
        : []),
    ],
  }

  const pendingWhere: Prisma.PendingContractWhereInput = {
    AND: [
      facilityVisiblePendingContractWhere(facilityFilter ?? facility.id),
      { status: { in: ["submitted", "revision_requested", "rejected"] } },
    ],
  }

  const [systemContracts, pendingContracts] = await Promise.all([
    prisma.contract.findMany({
      where: systemWhere,
      include: {
        vendor: { select: { id: true, name: true } },
        contractFacilities: { select: { facilityId: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.pendingContract.findMany({
      where: pendingWhere,
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: { submittedAt: "desc" },
    }),
  ])

  const systemRows: MergedContract[] = systemContracts.map((c) => ({
    id: `system:${c.id}`,
    contractId: c.id,
    name: c.name,
    source: "system",
    status: c.status,
    vendor: { id: c.vendor.id, name: c.vendor.name },
    contractType: c.contractType,
    facilityId: c.facilityId,
    facilities: Array.from(
      new Set([
        ...(c.facilityId ? [c.facilityId] : []),
        ...c.contractFacilities.map((cf) => cf.facilityId),
      ]),
    ),
    effectiveDate: c.effectiveDate,
    expirationDate: c.expirationDate,
    totalValue: Number(c.totalValue),
    score: null,
  }))

  const vendorRows: MergedContract[] = pendingContracts
    .map((p): MergedContract | null => {
      const mapped = mapPendingStatus(p.status)
      if (mapped === null) return null
      return {
        id: `vendor:${p.id}`,
        contractId: null,
        name: p.contractName,
        source: "vendor",
        status: mapped,
        vendor: { id: p.vendor.id, name: p.vendor.name },
        contractType: p.contractType,
        facilityId: p.facilityId,
        facilities: p.facilityId ? [p.facilityId] : [],
        effectiveDate: p.effectiveDate,
        expirationDate: p.expirationDate,
        totalValue: Number(p.totalValue ?? 0),
        score: null,
      }
    })
    .filter((x): x is MergedContract => x !== null)

  return serialize([...systemRows, ...vendorRows])
}
