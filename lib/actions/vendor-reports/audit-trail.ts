"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { buildRebateCalcAudit } from "@/lib/reports/coverage"
import type { RebateCalcAudit } from "@/lib/reports/audit-trail"

export async function getVendorRebateCalculationAudit(
  contractId: string,
): Promise<RebateCalcAudit> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    include: {
      vendor: { select: { id: true, name: true } },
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

  return serialize(buildRebateCalcAudit(contract, poLines))
}
