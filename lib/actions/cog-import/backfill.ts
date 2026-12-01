"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { recomputeAccrualsAfterCogChange } from "@/lib/contracts/recompute/after-cog-change"
import { logAudit } from "@/lib/audit"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export interface BackfillResult {
  vendorsProcessed: number
  pendingBefore: number
  pendingAfter: number
  enriched: number
  onContract: number
  priceVariance: number
  offContract: number
  outOfScope: number
  unknownVendor: number
  pending: number
}

export async function backfillCOGEnrichment(): Promise<BackfillResult> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const contracts = await prisma.contract.findMany({
    where: {
      ...contractsOwnedByFacility(facility.id),
      ...engineEligibleContractWhere(),
    },
    select: { id: true, vendorId: true, additionalVendorIds: true },
  })

  const pendingBefore = await prisma.cOGRecord.count({
    where: { facilityId: facility.id, matchStatus: "pending" },
  })

  const distinctVendors = Array.from(
    new Set(contracts.flatMap((c) => [c.vendorId, ...c.additionalVendorIds])),
  )
  for (const vendorId of distinctVendors) {
    await recomputeMatchStatusesForVendor(vendorId, facility.id)
  }
  await recomputeAccrualsAfterCogChange(facility.id, distinctVendors)

  const pendingAfter = await prisma.cOGRecord.count({
    where: { facilityId: facility.id, matchStatus: "pending" },
  })

  const dist = await prisma.cOGRecord.groupBy({
    by: ["matchStatus"],
    where: { facilityId: facility.id },
    _count: true,
  })
  const byStatus: Record<string, number> = {}
  for (const row of dist) byStatus[row.matchStatus] = row._count

  await logAudit({
    userId: user.id,
    action: "cog.backfill_enrichment",
    entityType: "facility",
    entityId: facility.id,
    metadata: {
      vendorsProcessed: distinctVendors.length,
      pendingBefore,
      pendingAfter,
      distribution: byStatus,
    },
  })

  return {
    vendorsProcessed: distinctVendors.length,
    pendingBefore,
    pendingAfter,
    enriched: Math.max(0, pendingBefore - pendingAfter),
    onContract: byStatus.on_contract ?? 0,
    priceVariance: byStatus.price_variance ?? 0,
    offContract: byStatus.off_contract_item ?? 0,
    outOfScope: byStatus.out_of_scope ?? 0,
    unknownVendor: byStatus.unknown_vendor ?? 0,
    pending: byStatus.pending ?? 0,
  }
}
