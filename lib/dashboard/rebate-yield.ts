import "server-only"
import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { loadContractsEarnedRateInWindow } from "@/lib/contracts/contract-current-spend"
import { combineEarnedRateBases } from "@/lib/contracts/contract-matched-spend"
import type { FacilityRebateYield } from "@/lib/dashboard/rebate-yield-display"

export async function loadFacilityRebateYield(
  facilityId: string,
  windowStart: Date,
  asOf: Date,
): Promise<FacilityRebateYield> {
  const rebateWhere = {
    facilityId,
    payPeriodEnd: { gte: windowStart, lte: asOf },
  }
  const contracts = await prisma.contract.findMany({
    where: {
      AND: [contractsOwnedByFacility(facilityId), { rebates: { some: rebateWhere } }],
    },
    select: {
      id: true,
      facilityId: true,
      vendorId: true,
      additionalVendorIds: true,
      contractFacilities: { select: { facilityId: true } },
      terms: { select: { appliesTo: true, categories: true } },
      rebates: {
        where: rebateWhere,
        select: { payPeriodStart: true, payPeriodEnd: true, rebateEarned: true },
      },
    },
  })
  const bases = await loadContractsEarnedRateInWindow(contracts, facilityId, windowStart, asOf)
  const earning = [...bases.values()].filter((b) => b.rebateEarned !== 0)
  return { ...combineEarnedRateBases(bases.values()), contractCount: earning.length }
}
