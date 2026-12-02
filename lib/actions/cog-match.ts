"use server"

import { prisma } from "@/lib/db"
import { invalidateFacilityAnalytics } from "@/lib/actions/analytics/_cache"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { resolveVendorIdsBulk } from "@/lib/vendors/resolve"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"

export async function matchCOGToContracts(): Promise<{
  totalRecords: number
  vendorsMatched: number
  vendorsUnmatched: number
  recordsUpdated: number
  onContractAfter: number
  recomputeFailures: { step: string; reason: string }[]
}> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const distinctVendors = await prisma.cOGRecord.groupBy({
    by: ["vendorName", "vendorId"],
    where: { facilityId: facility.id },
    _count: true,
  })

  const distinctNames = distinctVendors
    .map((g) => g.vendorName ?? "")
    .filter((n) => n.trim())
  const resolved = await resolveVendorIdsBulk(distinctNames, {
    createMissing: false,
    facilityId: facility.id,
  })

  const contractedVendorIds = new Set<string>()
  for (const c of await prisma.contract.findMany({
    where: {
      ...engineEligibleContractWhere(),
      ...contractsOwnedByFacility(facility.id),
    },
    select: { vendorId: true, additionalVendorIds: true },
  })) {
    contractedVendorIds.add(c.vendorId)
    for (const v of c.additionalVendorIds ?? []) contractedVendorIds.add(v)
  }

  let vendorsMatched = 0
  let vendorsUnmatched = 0
  let recordsUpdated = 0
  const totalRecords = distinctVendors.reduce((s, v) => s + v._count, 0)

  for (const group of distinctVendors) {
    const vendorName = group.vendorName ?? ""
    if (!vendorName.trim()) continue

    const currentVendorId = group.vendorId
    if (currentVendorId && contractedVendorIds.has(currentVendorId)) {
      vendorsMatched++
      continue
    }

    const matchedId = resolved.get(vendorName.toLowerCase())
    if (matchedId && matchedId !== currentVendorId) {
      const result = await prisma.cOGRecord.updateMany({
        where: {
          facilityId: facility.id,
          vendorName: insensitiveEquals(vendorName),
        },
        data: { vendorId: matchedId },
      })
      recordsUpdated += result.count

      if (contractedVendorIds.has(matchedId)) {
        vendorsMatched++
      } else {
        vendorsUnmatched++
      }
    } else {
      vendorsUnmatched++
    }
  }

  const changedVendorIds = new Set<string>()
  const changedContractIds = new Set<string>()
  for (const vendorId of contractedVendorIds) {
    const summary = await recomputeMatchStatusesForVendor(vendorId, facility.id)
    if (summary.changedContractIds.length === 0) continue
    changedVendorIds.add(vendorId)
    for (const id of summary.changedContractIds) changedContractIds.add(id)
  }
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, changedVendorIds, {
    onlyContractIds: [...changedContractIds],
  })

  const onContractAfter = await prisma.cOGRecord.count({
    where: {
      facilityId: facility.id,
      matchStatus: { in: ["on_contract", "price_variance"] },
    },
  })

  await invalidateFacilityAnalytics(facility.id)
  return {
    totalRecords,
    vendorsMatched,
    vendorsUnmatched,
    recordsUpdated,
    onContractAfter,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}
