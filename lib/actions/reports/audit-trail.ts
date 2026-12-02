"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { buildRebateCalcAudit } from "@/lib/reports/coverage"
import type { RebateCalcAudit } from "@/lib/reports/audit-trail"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { loadLatestFeedDate } from "@/lib/contracts/facility-feed-freshness"
import { contractAccrualFacilityIds } from "@/lib/contracts/contract-facility-scope"
import {
  openPeriodTierProgress,
  type OpenPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"

export async function getRebateCalculationAudit(
  contractId: string,
): Promise<RebateCalcAudit & { openPeriod: OpenPeriodTierProgress | null }> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    include: {
      vendor: { select: { id: true, name: true } },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        orderBy: { effectiveStart: "asc" },
        include: {
          tiers: { orderBy: { tierNumber: "asc" } },
        },
      },
      pricingItems: {
        select: {
          vendorItemNo: true,
          effectiveDate: true,
          expirationDate: true,
        },
      },
    },
  })

  const poLines = await prisma.pOLineItem.findMany({
    where: {
      purchaseOrder: {
        facilityId: facility.id,
        vendorId: contract.vendorId,
      },
    },
    include: {
      purchaseOrder: {
        select: { poNumber: true, orderDate: true },
      },
    },
  })

  const asOf = new Date()
  const [projection, latestFeedDate] = await Promise.all([
    loadContractOpenPeriodProjection(contract, facility.id, asOf),
    loadLatestFeedDate(contractAccrualFacilityIds(contract, facility.id), asOf),
  ])
  return serialize({
    ...buildRebateCalcAudit(contract, poLines),
    openPeriod: openPeriodTierProgress(contract, projection, asOf, latestFeedDate),
  })
}
