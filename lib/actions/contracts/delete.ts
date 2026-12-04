"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import {
  invalidateContractAnalytics,
  invalidateFacilitiesAnalytics,
  invalidateVendorAnalytics,
} from "@/lib/actions/analytics/_cache"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { rematchVendorCogForVendors } from "@/lib/cog/vendor-cog-recompute"
import { unlinkIncomingTieInLinks } from "@/lib/contracts/tie-in-capital-link"

export async function deleteContract(id: string) {
  const session = await requireFacility()
  const { facility } = session
  await requireCanMutate()

  const existing = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(id, facility.id),
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })

  const unlinkedIds = await prisma.$transaction(async (tx) => {
    const cleared = await unlinkIncomingTieInLinks(tx, id)
    await tx.contract.delete({ where: { id } })
    return cleared
  })

  await logAudit({
    userId: session.user.id,
    action: "contract.deleted",
    entityType: "contract",
    entityId: id,
    ...(unlinkedIds.length > 0 && {
      metadata: {
        tieInLinksCleared: unlinkedIds.length,
        tieInLinksClearedContractIds: unlinkedIds,
      },
    }),
  })

  const facilityIds = new Set<string>()
  if (existing.facilityId) facilityIds.add(existing.facilityId)
  for (const cf of existing.contractFacilities) facilityIds.add(cf.facilityId)
  if (facilityIds.size === 0) facilityIds.add(facility.id)
  const vendorIds = contractVendorIds(existing)
  for (const facilityId of facilityIds) {
    for (const vendorId of vendorIds) {
      await recomputeMatchStatusesForVendor(prisma, { vendorId, facilityId })
    }
  }
  const vendorCogFailures = await rematchVendorCogForVendors(vendorIds, {
    action: "deleteContract",
    contractId: id,
  })
  const accrualReport = await recomputeAccrualsAfterCogChange([...facilityIds], vendorIds)
  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard")
  await invalidateContractAnalytics(id)
  for (const unlinkedId of unlinkedIds) {
    revalidatePath(`/dashboard/contracts/${unlinkedId}`)
    await invalidateContractAnalytics(unlinkedId)
  }
  for (const vendorId of vendorIds) await invalidateVendorAnalytics(vendorId)
  await invalidateFacilitiesAnalytics(facilityIds)
  return {
    recomputeFailures: [
      ...vendorCogFailures,
      ...accrualRecomputeWarnings(accrualReport),
    ],
  }
}
