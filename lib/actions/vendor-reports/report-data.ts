"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import { computeSyntheticContractPeriods } from "@/lib/contracts/synthetic-periods"
import { buildReportDataRows } from "@/lib/reports/report-data-core"
import {
  contractsPrimaryOwnedByVendor,
  primaryContractOwnershipWhereVendor,
  scopeContractWhereToFacility,
} from "@/lib/actions/contracts-vendor-auth"
import {
  normalizeCapitalLineItems,
  sumCapitalCost,
  sumFinancedPrincipal,
} from "@/lib/contracts/capital-line-items"
import { sumRebateAppliedToCapital } from "@/lib/contracts/rebate-capital-filter"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

async function getVendorContractCapitalBalance(
  contractId: string,
  vendorId: string,
  divisionIds: string[] | undefined,
): Promise<{
  capitalCost: number
  paidToDate: number
  remainingBalance: number
} | null> {
  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendorId, divisionIds),
    select: {
      id: true,
      name: true,
      contractType: true,
      facilityId: true,
      totalValue: true,
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      payments: { select: { paymentAmount: true } },
      creditEntries: { select: { creditAmount: true } },
      rebates: { select: { collectionDate: true, rebateCollected: true } },
    },
  })
  if (!contract) return null

  const paymentsAppliedToCapital =
    contract.payments.reduce((s, p) => s + Number(p.paymentAmount), 0) +
    contract.creditEntries.reduce((s, c) => s + Number(c.creditAmount), 0)

  const lineItems = normalizeCapitalLineItems(contract)

  if (lineItems.length === 0) {
    const capitalCost =
      contract.contractType === "capital" ? Number(contract.totalValue) : 0
    if (!(capitalCost > 0)) return null
    const rebateAppliedToCapital = sumRebateAppliedToCapital(
      contract.rebates,
      contract.contractType === "capital" ? "tie_in" : contract.contractType,
    )
    const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
    return {
      capitalCost,
      paidToDate,
      remainingBalance: Math.max(0, capitalCost - paidToDate),
    }
  }

  const capitalCost = sumCapitalCost(lineItems)
  const financedPrincipal = sumFinancedPrincipal(lineItems)
  if (financedPrincipal <= 0) return null

  const isCapital = contract.contractType === "capital"
  const isTieIn = contract.contractType === "tie_in"
  const allRebates = isTieIn ? [...contract.rebates] : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: {
          tieInCapitalContractId: contract.id,
          facilityId: contract.facilityId,
        },
      },
      select: { collectionDate: true, rebateCollected: true },
    })
    allRebates.push(...siblingRebates)
    if (contract.rebates.length > 0) allRebates.push(...contract.rebates)
  }
  const rebateAppliedToCapital = sumRebateAppliedToCapital(
    allRebates,
    isCapital ? "tie_in" : contract.contractType,
  )
  const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
  return {
    capitalCost,
    paidToDate,
    remainingBalance: Math.max(0, financedPrincipal - paidToDate),
  }
}

export async function getVendorReportData(input: {
  vendorId?: string
  reportType: "usage" | "service" | "tie_in" | "capital" | "grouped"
  dateFrom: string
  dateTo: string
  facilityId?: string
}) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const { reportType, dateFrom, dateTo, facilityId } = input

  const contracts = await prisma.contract.findMany({
    where: {
      ...scopeContractWhereToFacility(
        contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
        facilityId,
      ),
      contractType: reportType === "grouped" ? "grouped" : reportType,
      ...engineEligibleContractWhere(),
    },
    include: {
      vendor: { select: { id: true, name: true } },
      facility: { select: { name: true } },
      terms: {
        select: {
          evaluationPeriod: true,
          appliesTo: true,
          categories: true,
          tiers: { orderBy: { tierNumber: "asc" as const } },
        },
        orderBy: { createdAt: "asc" as const },
      },
      periods: {
        where: {
          periodStart: { gte: new Date(dateFrom) },
          periodEnd: { lte: new Date(dateTo) },
        },
        orderBy: { periodStart: "asc" },
      },
      rebates: {
        select: {
          payPeriodEnd: true,
          rebateEarned: true,
          collectionDate: true,
          rebateCollected: true,
        },
      },
    },
    orderBy: { name: "asc" },
  })

  const windowEnd = new Date(dateTo)
  const windowStart = new Date(dateFrom)

  const { facilityCogCategoryUniverse } = await import(
    "@/lib/contracts/cog-category-universe"
  )
  const distinctFacilityIds = [
    ...new Set(
      contracts
        .map((c) => c.facilityId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ]
  const universeByFacility = new Map<string, string[]>()
  await Promise.all(
    distinctFacilityIds.map(async (fid) => {
      universeByFacility.set(fid, await facilityCogCategoryUniverse(fid))
    }),
  )

  const contractRows = await buildReportDataRows({
    contracts,
    windowStart,
    windowEnd,
    computeSynthetic: (c) =>
      c.facilityId
        ? computeSyntheticContractPeriods(
            c,
            c.facilityId,
            universeByFacility.get(c.facilityId),
          )
        : Promise.resolve(null),
    resolveCapital: (c) => getVendorContractCapitalBalance(c.id, vendor.id, divisionIds),
  })

  const isFacilityFiltered = Boolean(facilityId && facilityId !== "all")
  const facilityName = isFacilityFiltered
    ? (contracts.find((c) => c.facility?.name)?.facility?.name ??
      "Selected Facility")
    : "All Facilities"

  return serialize({
    facilityName,
    contracts: contractRows,
    reportType,
    dateFrom,
    dateTo,
  })
}
