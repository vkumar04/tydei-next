"use server"

import { CAPITAL_SPLIT_CONTRACT_SELECT, loadTieInCapitalTargets } from "@/lib/contracts/rebate-capital-filter"
import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsPrimaryOwnedByVendor,
  primaryContractOwnershipWhereVendor,
  scopeContractWhereToFacility,
} from "@/lib/actions/contracts-vendor-auth"
import { loadContractsMatchedDailySpend } from "@/lib/contracts/contract-matched-spend"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { buildReportOverview } from "@/lib/reports/overview-core"
import { reportAsOf } from "@/lib/reports/rebate-period-buckets"
import type { ReportsOverviewPayload } from "@/lib/actions/reports/overview"

export async function getVendorReportsOverview(input?: {
  dateFrom?: Date
  dateTo?: Date
  facilityId?: string
  contractId?: string
}): Promise<ReportsOverviewPayload> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const referenceDate = input?.dateTo ?? new Date()
  const cogAsOf = reportAsOf(input?.dateTo ?? null)
  const contractId =
    input?.contractId && input.contractId !== "all" ? input.contractId : undefined
  const contractScope = scopeContractWhereToFacility(
    contractId
      ? primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds)
      : contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    input?.facilityId,
  )

  const contractRows = await prisma.contract.findMany({
    where: contractScope,
    select: {
      id: true,
      status: true,
      expirationDate: true,
      totalValue: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })

  const cogWhere: Prisma.COGRecordWhereInput = { vendorId: vendor.id }
  if (input?.facilityId && input.facilityId !== "all")
    cogWhere.facilityId = input.facilityId
  cogWhere.transactionDate = {
    ...(input?.dateFrom ? { gte: input.dateFrom } : {}),
    lte: cogAsOf,
  }

  const cogRows = contractId
    ? await pickedContractSpendRows(contractRows, input?.dateFrom, cogAsOf)
    : await prisma.cOGRecord.findMany({
        where: cogWhere,
        select: { transactionDate: true, extendedPrice: true },
      })

  const rebateWhere: Prisma.RebateWhereInput = { contract: contractScope }
  if (input?.dateFrom || input?.dateTo) {
    rebateWhere.payPeriodEnd = {
      ...(input?.dateFrom ? { gte: input.dateFrom } : {}),
      ...(input?.dateTo ? { lte: input.dateTo } : {}),
    }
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

async function pickedContractSpendRows(
  contracts: { id: string; facilityId: string | null; contractFacilities: { facilityId: string }[] }[],
  from: Date | undefined,
  to: Date,
): Promise<{ transactionDate: Date; extendedPrice: number }[]> {
  if (contracts.length === 0) return []
  const daily = await loadContractsMatchedDailySpend(contracts, { from, to })
  return [...daily.values()]
    .flat()
    .map((d) => ({ transactionDate: d.day, extendedPrice: d.spend }))
}
