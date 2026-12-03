"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { bucketRebatesByType } from "@/lib/reports/infer-type"

export type { RebateTypeBucket } from "@/lib/reports/infer-type"

export async function getRebateBreakdownByType(input?: { vendorId?: string }) {
  try {
    const { facility } = await requireFacility()

    const vendorId = input?.vendorId && input.vendorId !== "all" ? input.vendorId : null
    const baseWhere = vendorId
      ? { AND: [contractsOwnedByFacility(facility.id), { vendorId }] }
      : contractsOwnedByFacility(facility.id)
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
    console.error("[getRebateBreakdownByType]", err)
    throw err
  }
}
