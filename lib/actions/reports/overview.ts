"use server"

import { CAPITAL_SPLIT_CONTRACT_SELECT } from "@/lib/contracts/rebate-capital-filter"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { buildReportOverview } from "@/lib/reports/overview-core"

export type { ReportsOverviewPayload } from "@/lib/reports/overview-core"

export async function getReportsOverview(input?: {
  dateFrom?: Date
  dateTo?: Date
}) {
  const { facility } = await requireFacility()
  const referenceDate = input?.dateTo ?? new Date()

  const contractRows = await prisma.contract.findMany({
    where: contractsOwnedByFacility(facility.id),
    select: {
      status: true,
      expirationDate: true,
      totalValue: true,
    },
  })

  const cogWhere: {
    facilityId: string
    transactionDate?: { gte?: Date; lte?: Date }
  } = { facilityId: facility.id }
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
    facilityId: string
    payPeriodEnd?: { gte?: Date; lte?: Date }
  } = { facilityId: facility.id }
  if (input?.dateFrom || input?.dateTo) {
    rebateWhere.payPeriodEnd = {}
    if (input?.dateFrom) rebateWhere.payPeriodEnd.gte = input.dateFrom
    if (input?.dateTo) rebateWhere.payPeriodEnd.lte = input.dateTo
  }

  const rebateRows = await prisma.rebate.findMany({
    where: rebateWhere,
    select: {
      payPeriodEnd: true,
      rebateEarned: true,
      contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
    },
  })

  return serialize(
    buildReportOverview({ contractRows, cogRows, rebateRows, referenceDate }),
  )
}
