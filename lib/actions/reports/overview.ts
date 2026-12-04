"use server"

import { CAPITAL_SPLIT_CONTRACT_SELECT, loadTieInCapitalTargets } from "@/lib/contracts/rebate-capital-filter"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { buildReportOverview } from "@/lib/reports/overview-core"
import { reportVendorFilterScope } from "@/lib/reports/vendor-filter-scope"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { reportEarnedWindow } from "@/lib/reports/report-data-core"
import type { Prisma } from "@/lib/generated/prisma/client"

export type { ReportsOverviewPayload } from "@/lib/reports/overview-core"

export async function getReportsOverview(input?: {
  dateFrom?: Date
  dateTo?: Date
  vendorId?: string
}) {
  const { facility } = await requireFacility()
  const earnedWindow =
    input?.dateFrom || input?.dateTo
      ? reportEarnedWindow(input?.dateFrom ?? new Date(0), input?.dateTo ?? new Date())
      : null
  const referenceDate = earnedWindow?.asOf ?? new Date()
  const contractScope = contractsOwnedByFacility(facility.id)
  const vendorId =
    input?.vendorId && input.vendorId !== "all" ? input.vendorId : null

  const vendorContracts = vendorId
    ? await prisma.contract.findMany({
        where: { AND: [contractScope, { vendorId }] },
        select: {
          id: true,
          vendorId: true,
          additionalVendorIds: true,
          status: true,
          expirationDate: true,
          totalValue: true,
        },
      })
    : null
  const scope = vendorContracts
    ? reportVendorFilterScope(vendorId ?? "", vendorContracts)
    : null

  const contractRows =
    vendorContracts ??
    (await prisma.contract.findMany({
      where: contractScope,
      select: {
        status: true,
        expirationDate: true,
        totalValue: true,
      },
    }))

  const transactionDate =
    input?.dateFrom || input?.dateTo
      ? {
          ...(input?.dateFrom ? { gte: input.dateFrom } : {}),
          ...(input?.dateTo ? { lte: input.dateTo } : {}),
        }
      : undefined

  const cogRows = await prisma.cOGRecord.findMany({
    where: {
      facilityId: facility.id,
      ...(scope ? scope.cogWhere : {}),
      ...(transactionDate ? { transactionDate } : {}),
    },
    select: { transactionDate: true, extendedPrice: true },
  })

  const rebateWhere: Prisma.RebateWhereInput = {
    facilityId: facility.id,
    contract: engineEligibleContractWhere(),
    ...(scope ? { contractId: { in: scope.contractIds } } : {}),
    ...(earnedWindow
      ? { payPeriodEnd: { gte: earnedWindow.rangeStart, lte: earnedWindow.asOf } }
      : {}),
  }

  const rebateRows = await prisma.rebate.findMany({
    where: rebateWhere,
    select: {
      id: true,
      payPeriodEnd: true,
      rebateEarned: true,
      contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
    },
  }).then((rows) => loadTieInCapitalTargets(prisma, rows, null))

  return serialize(
    buildReportOverview({ contractRows, cogRows, rebateRows, referenceDate }),
  )
}
