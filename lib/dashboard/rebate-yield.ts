import "server-only"
import { prisma } from "@/lib/db"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { loadContractsEarnedRateInWindow } from "@/lib/contracts/contract-current-spend"
import {
  combineEarnedRateBases,
  type EarnedRateBasis,
} from "@/lib/contracts/contract-matched-spend"

export async function loadFacilityRebateYield(
  facilityId: string,
  windowStart: Date,
  asOf: Date,
): Promise<EarnedRateBasis> {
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
      contractFacilities: { select: { facilityId: true } },
      rebates: {
        where: rebateWhere,
        select: { payPeriodStart: true, payPeriodEnd: true, rebateEarned: true },
      },
    },
  })
  const bases = await loadContractsEarnedRateInWindow(contracts, facilityId, windowStart, asOf)
  return combineEarnedRateBases(bases.values())
}
