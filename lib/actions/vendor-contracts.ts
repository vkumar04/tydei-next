"use server"

import { prisma } from "@/lib/db"
import { loadContractsMatchedSpend } from "@/lib/contracts/contract-matched-spend"
import { rebateNotesForDisplay } from "@/lib/contracts/ledger-notes-display"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { Prisma } from "@/lib/generated/prisma/client"
import type { ContractStatus } from "@/lib/generated/prisma/client"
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
import { insensitiveContains } from "@/lib/db/insensitive-equals"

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

const VENDOR_CONTRACT_LIST_SELECT = {
  id: true,
  name: true,
  contractNumber: true,
  vendorId: true,
  facilityId: true,
  vendorDivisionId: true,
  productCategoryId: true,
  contractType: true,
  status: true,
  effectiveDate: true,
  expirationDate: true,
  totalValue: true,
  createdAt: true,
  updatedAt: true,
  facility: { select: { id: true, name: true } },
  productCategory: { select: { id: true, name: true } },
} satisfies Prisma.ContractSelect

type VendorContractListRecord = Prisma.ContractGetPayload<{
  select: typeof VENDOR_CONTRACT_LIST_SELECT
}>

type VendorContractListRow = Omit<VendorContractListRecord, "totalValue"> & {
  totalValue: Prisma.Decimal | null
  financialsRestricted: boolean
}

function toVendorContractListRow(
  c: VendorContractListRecord,
  vendorId: string,
): VendorContractListRow {
  const restricted = c.vendorId !== vendorId
  return {
    id: c.id,
    name: c.name,
    contractNumber: c.contractNumber,
    vendorId: c.vendorId,
    facilityId: c.facilityId,
    vendorDivisionId: c.vendorDivisionId,
    productCategoryId: c.productCategoryId,
    contractType: c.contractType,
    status: c.status,
    effectiveDate: c.effectiveDate,
    expirationDate: c.expirationDate,
    totalValue: restricted ? null : c.totalValue,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    facility: c.facility ? { id: c.facility.id, name: c.facility.name } : null,
    productCategory: c.productCategory
      ? { id: c.productCategory.id, name: c.productCategory.name }
      : null,
    financialsRestricted: restricted,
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
        { name: insensitiveContains(search) },
        { contractNumber: insensitiveContains(search) },
        { facility: { name: insensitiveContains(search) } },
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
      select: VENDOR_CONTRACT_LIST_SELECT,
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
    contracts: contracts.map((c) => toVendorContractListRow(c, vendor.id)),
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
      contractFacilities: { select: { facilityId: true } },
    },
  })

  const [spendAgg, cogAgg, rebateRows] = await Promise.all([
    prisma.contractPeriod.aggregate({
      where: { contractId: id },
      _sum: { totalSpend: true },
    }),
    loadContractsMatchedSpend([contract]),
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
  const cogSpend = cogAgg.get(contract.id) ?? 0
  const lifetimeTotals = {
    spend: periodSpend > 0 ? periodSpend : cogSpend,
    rebateEarned: sumEarnedRebatesLifetime(rebateRows),
    rebateCollected: sumCollectedRebates(rebateRows),
  }

  return serialize({
    ...contract,
    lifetimeTotals,
    rebates: rebateRows.map((r) => ({ ...r, notes: rebateNotesForDisplay(r.notes) })),
  })
}
