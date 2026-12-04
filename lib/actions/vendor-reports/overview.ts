"use server"

import { CAPITAL_SPLIT_CONTRACT_SELECT, loadTieInCapitalTargets } from "@/lib/contracts/rebate-capital-filter"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsPrimaryOwnedByVendor,
  scopeContractWhereToFacility,
} from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { buildReportOverview } from "@/lib/reports/overview-core"
import type { ReportsOverviewPayload } from "@/lib/actions/reports/overview"

export async function getVendorReportsOverview(input?: {
  dateFrom?: Date
  dateTo?: Date
  facilityId?: string
}): Promise<ReportsOverviewPayload> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const referenceDate = input?.dateTo ?? new Date()
  const contractScope = scopeContractWhereToFacility(
    contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    input?.facilityId,
  )

  const contractRows = await prisma.contract.findMany({
    where: contractScope,
    select: {
      status: true,
      expirationDate: true,
      totalValue: true,
    },
  })

  const cogWhere: {
    vendorId: string
    facilityId?: string
    transactionDate?: { gte?: Date; lte?: Date }
  } = { vendorId: vendor.id }
  if (input?.facilityId && input.facilityId !== "all")
    cogWhere.facilityId = input.facilityId
  if (input?.dateFrom || input?.dateTo) {
    cogWhere.transactionDate = {}
    if (input?.dateFrom) cogWhere.transactionDate.gte = input.dateFrom
    if (input?.dateTo) cogWhere.transactionDate.lte = input.dateTo
  }

  const cogRows = await prisma.cOGRecord.findMany({
    where: cogWhere,
    select: { transactionDate: true, extendedPrice: true },
  })

  const rebateWhere: {
    contract: ReturnType<typeof contractsPrimaryOwnedByVendor>
    payPeriodEnd?: { gte?: Date; lte?: Date }
  } = { contract: contractScope }
  if (input?.dateFrom || input?.dateTo) {
    rebateWhere.payPeriodEnd = {}
    if (input?.dateFrom) rebateWhere.payPeriodEnd.gte = input.dateFrom
    if (input?.dateTo) rebateWhere.payPeriodEnd.lte = input.dateTo
  }

  const rebateRows = await prisma.rebate.findMany({
    where: rebateWhere,
    select: {
      id: true,
      payPeriodEnd: true,
      rebateEarned: true,
      contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
    },
  }).then((rows) => loadTieInCapitalTargets(prisma, rows, contractsPrimaryOwnedByVendor(vendor.id, divisionIds)))

  return serialize(
    buildReportOverview({ contractRows, cogRows, rebateRows, referenceDate }),
  )
}
