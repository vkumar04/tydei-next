"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  primaryContractOwnershipWhereVendor,
  purchaseOrderPrimaryVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { PO_COMMITTED_STATUSES } from "@/lib/purchase-orders/status-flow"
import { serialize } from "@/lib/serialize"
import { buildRebateCalcAudit } from "@/lib/reports/coverage"
import type { RebateCalcAudit } from "@/lib/reports/audit-trail"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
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
      OR: [{ contractId: contract.id }, { contractId: null }],
      purchaseOrder: {
        AND: [
          {
            facilityId: contract.facilityId ?? undefined,
            vendorId: vendor.id,
            status: { in: [...PO_COMMITTED_STATUSES] },
          },
          { OR: [{ contractId: null }, { contractId: contract.id }] },
          purchaseOrderPrimaryVisibleWhere(vendor.id, divisionIds),
        ],
      },
    },
    include: {
      purchaseOrder: {
        select: { poNumber: true, orderDate: true },
      },
    },
  })

  const asOf = new Date()
  const projection = await loadContractOpenPeriodProjection(contract, null, asOf)
  const openPeriod = openPeriodTierProgress(contract, projection, asOf, asOf)
  return serialize({
    ...buildRebateCalcAudit(contract, poLines),
    openPeriod: openPeriod ? { ...openPeriod, latestFeedDate: null } : null,
  })
}
