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
import {
  CAPITAL_SPLIT_CONTRACT_SELECT,
  attachTieInCapitalTargets,
  loadCollectedCapitalPaydown,
} from "@/lib/contracts/rebate-capital-filter"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"
import { contractAnchorFacilityId } from "@/lib/contracts/contract-facility-scope"
import { tieInSiblingContractWhere } from "@/lib/contracts/tie-in-capital-link"
import type { ReportContractType } from "@/lib/reports/report-contract-scope"
import { amortizationCardFigures } from "@/lib/contracts/capital-schedule-types"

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
      tieInCapitalContractId: true,
      vendorId: true,
      facilityId: true,
      totalValue: true,
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      payments: { select: { paymentAmount: true } },
      creditEntries: { select: { creditAmount: true } },
      rebates: { select: { id: true, collectionDate: true, rebateCollected: true } },
    },
  })
  if (!contract) return null
  const ledgerScope = contractsPrimaryOwnedByVendor(vendorId, divisionIds)
  const splitContract = {
    id: contract.id,
    contractType: contract.contractType,
    tieInCapitalContractId: contract.tieInCapitalContractId,
    vendorId: contract.vendorId,
    facilityId: contract.facilityId,
  }
  const ownRebates = contract.rebates.map((r) => ({ ...r, contract: splitContract }))

  const paymentsAppliedToCapital =
    contract.payments.reduce((s, p) => s + Number(p.paymentAmount), 0) +
    contract.creditEntries.reduce((s, c) => s + Number(c.creditAmount), 0)

  const lineItems = normalizeCapitalLineItems(contract)

  if (lineItems.length === 0) {
    const capitalCost =
      contract.contractType === "capital" ? Number(contract.totalValue) : 0
    if (!(capitalCost > 0)) return null
    const rebateAppliedToCapital = await loadCollectedCapitalPaydown(
      prisma,
      ownRebates,
      ledgerScope,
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
  const allRebates = isTieIn ? [...ownRebates] : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: {
          AND: [tieInSiblingContractWhere(contract), ledgerScope],
        },
      },
      select: {
        id: true,
        collectionDate: true,
        rebateCollected: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    })
    allRebates.push(
      ...attachTieInCapitalTargets(siblingRebates, [
        { id: contract.id, vendorId: contract.vendorId, facilityId: contract.facilityId },
      ]),
      ...ownRebates,
    )
  }
  const linkedCapitalContract =
    isTieIn && contract.tieInCapitalContractId && contract.facilityId
      ? await prisma.contract.findFirst({
          where: {
            AND: [
              { vendorId: contract.vendorId, facilityId: contract.facilityId },
              primaryContractOwnershipWhereVendor(
                contract.tieInCapitalContractId,
                vendorId,
                divisionIds,
              ),
            ],
          },
          select: { id: true, name: true },
        })
      : null
  const rebateAppliedToCapital = await loadCollectedCapitalPaydown(prisma, allRebates, ledgerScope)
  const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)
  const figures = amortizationCardFigures({
    capitalCost,
    financedPrincipal,
    remainingBalance,
    paidToDate,
    rebateAppliedToCapital,
    paymentsAppliedToCapital,
    projectedEndOfTermBalance: null,
    linkedCapitalContract,
  })
  return {
    capitalCost,
    paidToDate: figures.paidToDate,
    remainingBalance: figures.remainingBalance,
  }
}

export async function getVendorReportData(input: {
  vendorId?: string
  reportType: ReportContractType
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
      contractType: reportType,
      ...engineEligibleContractWhere(),
    },
    include: {
      vendor: { select: { id: true, name: true } },
      facility: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        select: {
          evaluationPeriod: true,
          effectiveStart: true,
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

  const contractRows = await buildReportDataRows({
    contracts,
    windowStart,
    windowEnd,
    computeSynthetic: (c) => {
      const anchorFacilityId = contractAnchorFacilityId(c)
      return anchorFacilityId
        ? computeSyntheticContractPeriods(c, anchorFacilityId, {
            start: windowStart,
            end: windowEnd,
          })
        : Promise.resolve(null)
    },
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
