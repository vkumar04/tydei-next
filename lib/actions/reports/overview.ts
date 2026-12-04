"use server"

import { CAPITAL_SPLIT_CONTRACT_SELECT, loadTieInCapitalTargets } from "@/lib/contracts/rebate-capital-filter"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { buildReportOverview } from "@/lib/reports/overview-core"
import { reportVendorFilterScope } from "@/lib/reports/vendor-filter-scope"
import { reportContractWhere } from "@/lib/reports/report-contract-scope"
import type { Prisma } from "@/lib/generated/prisma/client"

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

  const vendorContracts = vendorId
    ? await prisma.contract.findMany({
        where: { AND: [contractsOwnedByFacility(facility.id), { vendorId }] },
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
      where: contractsOwnedByFacility(facility.id),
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
    contract: reportContractWhere(facility.id),
    ...(scope ? { contractId: { in: scope.contractIds } } : {}),
    ...(transactionDate ? { payPeriodEnd: transactionDate } : {}),
  }

  const rebateRows = await prisma.rebate.findMany({
    where: rebateWhere,
    select: {
      payPeriodEnd: true,
      rebateEarned: true,
      contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
    },
  }).then((rows) => loadTieInCapitalTargets(prisma, rows))

  return serialize(
    buildReportOverview({ contractRows, cogRows, rebateRows, referenceDate }),
  )
}
