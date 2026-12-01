"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { Prisma } from "@/lib/generated/prisma/client"
import type { Contract, ContractStatus } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import {
  primaryContractOwnershipWhereVendor,
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  scopeContractWhereToFacility,
} from "@/lib/actions/contracts-vendor-auth"
import {
  countContractLifecycle,
  isExpiringWithin,
  effectiveContractStatus,
  effectiveStatusWhere,
} from "@/lib/contracts/lifecycle-status"

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 500
const EXPIRING_SOON_WINDOW_DAYS = 30

const ZERO_STATUS_COUNTS: Record<ContractStatus, number> = {
  active: 0,
  expired: 0,
  expiring: 0,
  draft: 0,
  pending: 0,
}

const ZERO = new Prisma.Decimal(0)

function redactNonPrimaryFinancials<T extends Contract>(
  contract: T,
  vendorId: string,
): T & { financialsRestricted: boolean } {
  if (contract.vendorId === vendorId) return { ...contract, financialsRestricted: false }
  return {
    ...contract,
    totalValue: ZERO,
    annualValue: ZERO,
    complianceRate: null,
    currentMarketShare: null,
    marketShareCommitment: null,
    marketShareCommitmentByCategory: null,
    financialsRestricted: true,
  }
}

export async function getVendorContracts(input: {
  vendorId?: string
  status?: ContractStatus | "all"
  search?: string
  facilityId?: string
  page?: number
  pageSize?: number
}) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const { status, search, facilityId, page = 1 } = input
  const pageSize = Math.min(
    Math.max(1, Math.trunc(input.pageSize ?? DEFAULT_PAGE_SIZE)),
    MAX_PAGE_SIZE,
  )
  const skip = (Math.max(1, page) - 1) * pageSize

  const portfolioWhere = contractsOwnedByVendor(vendor.id, divisionIds)
  const primaryPortfolioWhere = contractsPrimaryOwnedByVendor(vendor.id, divisionIds)

  const conditions: Prisma.ContractWhereInput[] = [
    scopeContractWhereToFacility(portfolioWhere, facilityId),
  ]

  const now = new Date()
  if (status && status !== "all") {
    conditions.push(effectiveStatusWhere(status, now))
  }
  if (search) {
    conditions.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { contractNumber: { contains: search, mode: "insensitive" } },
        { facility: { name: { contains: search, mode: "insensitive" } } },
      ],
    })
  }

  const where: Prisma.ContractWhereInput = { AND: conditions }

  const [
    contracts,
    total,
    portfolioCount,
    portfolioValueAgg,
    lifecycleRows,
    portfolioFacilities,
  ] = await Promise.all([
    prisma.contract.findMany({
      where,
      include: {
        facility: { select: { id: true, name: true } },
        productCategory: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.contract.count({ where }),
    prisma.contract.count({ where: portfolioWhere }),
    prisma.contract.aggregate({
      where: primaryPortfolioWhere,
      _sum: { totalValue: true },
    }),
    prisma.contract.findMany({
      where: portfolioWhere,
      select: { status: true, effectiveDate: true, expirationDate: true },
    }),
    prisma.facility.findMany({
      where: { contracts: { some: portfolioWhere } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ])

  const portfolioRows = lifecycleRows ?? []
  const statusCounts: Record<ContractStatus, number> = { ...ZERO_STATUS_COUNTS }
  for (const row of portfolioRows) {
    statusCounts[effectiveContractStatus(row, now)] += 1
  }
  const lifecycle = countContractLifecycle(portfolioRows, now)
  const expiringSoonCount = portfolioRows.filter((row) =>
    isExpiringWithin(row, EXPIRING_SOON_WINDOW_DAYS, now),
  ).length

  const portfolio = {
    contractCount: portfolioCount,
    totalValue: Number(portfolioValueAgg._sum.totalValue ?? 0),
    activeCount: lifecycle.active,
    statusCounts,
    facilities: portfolioFacilities,
    facilitiesServed: portfolioFacilities.length,
    expiringSoonCount,
    expiringSoonWindowDays: EXPIRING_SOON_WINDOW_DAYS,
  }

  if (contracts.length === 0) {
    console.info("[getVendorContracts] empty result", {
      vendorId: vendor.id,
      status,
      search,
      total,
      portfolioContractCount: portfolio.contractCount,
    })
  }

  return serialize({
    contracts: contracts.map((c) => redactNonPrimaryFinancials(c, vendor.id)),
    total,
    page,
    pageSize,
    hasMore: skip + contracts.length < total,
    portfolio,
  })
}

export async function getVendorContractDetail(id: string, _vendorId?: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(id, vendor.id, divisionIds),
    include: {
      vendor: { select: { id: true, name: true, logoUrl: true } },
      vendorDivision: { select: { id: true, name: true } },
      facility: { select: { id: true, name: true } },
      productCategory: { select: { id: true, name: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      documents: { orderBy: { uploadDate: "desc" } },
      periods: { orderBy: { periodEnd: "desc" }, take: 4 },
      changeProposals: { orderBy: { submittedAt: "desc" } },
    },
  })

  const [spendAgg, cogAgg, rebateRows] = await Promise.all([
    prisma.contractPeriod.aggregate({
      where: { contractId: id },
      _sum: { totalSpend: true },
    }),
    prisma.cOGRecord.aggregate({
      where: { contractId: id },
      _sum: { extendedPrice: true },
    }),
    prisma.rebate.findMany({
      where: { contractId: id },
      select: {
        id: true,
        rebateEarned: true,
        rebateCollected: true,
        payPeriodStart: true,
        payPeriodEnd: true,
        collectionDate: true,
        notes: true,
        period: { select: { tierAchieved: true } },
      },
      orderBy: { payPeriodEnd: "desc" },
    }),
  ])
  const periodSpend = Number(spendAgg._sum.totalSpend ?? 0)
  const cogSpend = Number(cogAgg._sum.extendedPrice ?? 0)
  const lifetimeTotals = {
    spend: periodSpend > 0 ? periodSpend : cogSpend,
    rebateEarned: sumEarnedRebatesLifetime(rebateRows),
    rebateCollected: sumCollectedRebates(rebateRows),
  }

  return serialize({ ...contract, lifetimeTotals, rebates: rebateRows })
}
