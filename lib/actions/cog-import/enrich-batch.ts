"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { logAudit } from "@/lib/audit"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"

export async function recomputeAllCOGEnrichments(): Promise<{
  vendorsProcessed: number
  totalRecordsUpdated: number
  recomputeFailures: { step: string; reason: string }[]
}> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const rows = await prisma.cOGRecord.findMany({
    where: { facilityId: facility.id, vendorId: { not: null } },
    select: { vendorId: true },
  })

  const vendorIds = new Set<string>()
  for (const r of rows) {
    if (r.vendorId) vendorIds.add(r.vendorId)
  }

  let vendorsProcessed = 0
  let totalRecordsUpdated = 0
  const changedVendorIds = new Set<string>()
  const changedContractIds = new Set<string>()
  for (const vendorId of vendorIds) {
    try {
      const summary = await recomputeMatchStatusesForVendor(prisma, {
        vendorId,
        facilityId: facility.id,
      })
      vendorsProcessed++
      totalRecordsUpdated += summary.updated
      if (summary.changedContractIds.length > 0) {
        changedVendorIds.add(vendorId)
        for (const id of summary.changedContractIds) changedContractIds.add(id)
      }
    } catch (err) {
      console.warn(
        `[cog-enrich-batch] recompute failed for vendor ${vendorId}`,
        err,
      )
    }
  }

  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, changedVendorIds, {
    onlyContractIds: [...changedContractIds],
  })

  await logAudit({
    userId: user.id,
    action: "cog.all_enrichments_recomputed",
    entityType: "cogRecord",
    metadata: {
      vendorsProcessed,
      totalRecordsUpdated,
      vendorsSeen: vendorIds.size,
    },
  })

  return {
    vendorsProcessed,
    totalRecordsUpdated,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}
