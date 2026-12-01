"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import {
  invalidateContractAnalytics,
  invalidateFacilityAnalytics,
  invalidateVendorAnalytics,
} from "@/lib/actions/analytics/_cache"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"

export async function deleteContract(id: string) {
  const session = await requireFacility()
  const { facility } = session
  await requireCanMutate()

  const existing = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(id, facility.id),
    select: {
      id: true,
      vendorId: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })

  await prisma.contract.delete({ where: { id } })

  await logAudit({
    userId: session.user.id,
    action: "contract.deleted",
    entityType: "contract",
    entityId: id,
  })

  const facilityIds = new Set<string>()
  if (existing.facilityId) facilityIds.add(existing.facilityId)
  for (const cf of existing.contractFacilities) facilityIds.add(cf.facilityId)
  if (facilityIds.size === 0) facilityIds.add(facility.id)
  for (const facilityId of facilityIds) {
    await recomputeMatchStatusesForVendor(prisma, {
      vendorId: existing.vendorId,
      facilityId,
    })
  }
  const accrualReport = await recomputeAccrualsAfterCogChange([...facilityIds], [
    existing.vendorId,
  ])
  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard")
  await invalidateContractAnalytics(id)
  await invalidateVendorAnalytics(existing.vendorId)
  if (existing.facilityId) {
    await invalidateFacilityAnalytics(existing.facilityId)
  }
  return { recomputeFailures: accrualRecomputeWarnings(accrualReport) }
}
