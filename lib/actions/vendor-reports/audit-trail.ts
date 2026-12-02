"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { buildRebateCalcAudit } from "@/lib/reports/coverage"
import type { RebateCalcAudit } from "@/lib/reports/audit-trail"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { loadLatestFeedDate } from "@/lib/contracts/facility-feed-freshness"
import { contractParticipatingFacilityIds } from "@/lib/contracts/contract-facility-scope"
import {
  openPeriodTierProgress,
  type OpenPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"

export async function getVendorRebateCalculationAudit(
  contractId: string,
): Promise<RebateCalcAudit & { openPeriod: OpenPeriodTierProgress | null }> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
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

  if (!contract) {
    throw new Error("Contract not found")
  }

  const poLines = await prisma.pOLineItem.findMany({
    where: {
      purchaseOrder: {
        facilityId: contract.facilityId ?? undefined,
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
    loadContractOpenPeriodProjection(contract, null, asOf),
    loadLatestFeedDate(contractParticipatingFacilityIds(contract), asOf),
  ])
  const openPeriod = openPeriodTierProgress(contract, projection, asOf, latestFeedDate)
  return serialize({
    ...buildRebateCalcAudit(contract, poLines),
    openPeriod: openPeriod ? { ...openPeriod, latestFeedDate: null } : null,
  })
}
