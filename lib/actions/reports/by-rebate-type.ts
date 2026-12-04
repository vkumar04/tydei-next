"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { bucketRebatesByTypeInWindow } from "@/lib/reports/infer-type"
import { reportEarnedWindow } from "@/lib/reports/report-data-core"

export type { RebateTypeBucket, RebateTypeWindowBucket } from "@/lib/reports/infer-type"

export async function getRebateBreakdownByType(input: {
  vendorId?: string
  dateFrom: string
  dateTo: string
}) {
  try {
    const { facility } = await requireFacility()

    const vendorId = input.vendorId && input.vendorId !== "all" ? input.vendorId : null
    const baseWhere = vendorId
      ? { AND: [contractsOwnedByFacility(facility.id), { vendorId }] }
      : contractsOwnedByFacility(facility.id)
    const { rangeStart, asOf } = reportEarnedWindow(
      new Date(input.dateFrom),
      new Date(input.dateTo),
    )
    const rebates = await prisma.rebate.findMany({
      where: {
        contract: baseWhere,
        payPeriodEnd: { gte: rangeStart, lte: asOf },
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

    return serialize(bucketRebatesByTypeInWindow(rebates, termTypeById, rangeStart, asOf))
  } catch (err) {
    console.error("[getRebateBreakdownByType]", err)
    throw err
  }
}
