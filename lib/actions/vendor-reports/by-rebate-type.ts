"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsPrimaryOwnedByVendor,
  scopeContractWhereToFacility,
} from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { bucketRebatesByType } from "@/lib/reports/infer-type"

export type { RebateTypeBucket } from "@/lib/reports/infer-type"

export async function getVendorRebateBreakdownByType(input?: {
  facilityId?: string
}) {
  try {
    const { vendor, divisionIds } = await requireVendorDivisionScope()

    const baseWhere = scopeContractWhereToFacility(
      contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
      input?.facilityId,
    )
    const rebates = await prisma.rebate.findMany({
      where: {
        contract: baseWhere,
      },
      select: {
        contractId: true,
        payPeriodEnd: true,
        rebateEarned: true,
        rebateCollected: true,
        collectionDate: true,
        notes: true,
      },
    })

    const terms = await prisma.contractTerm.findMany({
      where: { contract: baseWhere },
      select: { id: true, termType: true },
    })
    const termTypeById = new Map(terms.map((t) => [t.id, t.termType]))

    const result = bucketRebatesByType(
      rebates,
      termTypeById,
      sumCollectedRebates,
    )
    return serialize(result)
  } catch (err) {
    console.error("[getVendorRebateBreakdownByType]", err)
    throw err
  }
}
