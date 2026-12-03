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
  vendorId?: string
}) {
  const { facility } = await requireFacility()
  const referenceDate = input?.dateTo ?? new Date()
  const vendorId =
    input?.vendorId && input.vendorId !== "all" ? input.vendorId : null

  const contractRows = await prisma.contract.findMany({
    where: vendorId
      ? { AND: [contractsOwnedByFacility(facility.id), { vendorId }] }
      : contractsOwnedByFacility(facility.id),
    select: {
      status: true,
      expirationDate: true,
      totalValue: true,
    },
  })

  const cogWhere: {
    facilityId: string
    vendorId?: string
    transactionDate?: { gte?: Date; lte?: Date }
  } = vendorId
    ? { facilityId: facility.id, vendorId }
    : { facilityId: facility.id }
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
    contract?: { vendorId: string }
    payPeriodEnd?: { gte?: Date; lte?: Date }
  } = vendorId
    ? { facilityId: facility.id, contract: { vendorId } }
    : { facilityId: facility.id }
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
