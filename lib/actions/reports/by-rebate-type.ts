"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { bucketRebatesByType } from "@/lib/reports/infer-type"
import { reportRebateContractWhere } from "@/lib/reports/report-contract-scope"

export type { RebateTypeBucket } from "@/lib/reports/infer-type"

export async function getRebateBreakdownByType(input?: { vendorId?: string }) {
  try {
    const { facility } = await requireFacility()

    const vendorId = input?.vendorId && input.vendorId !== "all" ? input.vendorId : null
    const baseWhere = vendorId
      ? { AND: [reportRebateContractWhere(facility.id), { vendorId }] }
      : reportRebateContractWhere(facility.id)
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

    return serialize(bucketRebatesByType(rebates, termTypeById, sumCollectedRebates, new Date(), "every_row"))
  } catch (err) {
    console.error("[getRebateBreakdownByType]", err)
    throw err
  }
}
