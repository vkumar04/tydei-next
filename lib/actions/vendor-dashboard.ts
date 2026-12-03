"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import { vendorAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
  pendingContractDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { serialize } from "@/lib/serialize"
import { computeCategoryMarketShare } from "@/lib/contracts/market-share-filter"
import {
  applyFacilityCategoryMaps,
  loadConfirmedCategoryMapsForFacilities,
} from "@/lib/categories/resolve"
import { loadContractCategoryMap } from "@/lib/categories/contract-category-map"
import {
  CAPITAL_SPLIT_CONTRACT_SELECT,
  splitEarnedRebatesLifetime,
} from "@/lib/contracts/rebate-capital-filter"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import { effectiveStatusWhere } from "@/lib/contracts/lifecycle-status"

export async function getVendorDashboardStats(_vendorId?: string) {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  return computeVendorDashboardStats(
    sessionVendor.id,
    divisionIds,
    floorToHour(new Date()),
  )
}

async function computeVendorDashboardStats(
  vendorId: string,
  divisionIds: string[] | undefined,
  now: Date,
) {
  "use cache"
  cacheTag(vendorAnalyticsTag(vendorId))
  cacheLife("minutes")
  const owned = contractsOwnedByVendor(vendorId, divisionIds)
  const primary = contractsPrimaryOwnedByVendor(vendorId, divisionIds)

  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)

  const [
    activeContracts,
    totalContracts,
    contractAgg,
    rebateRows,
    activeFacilities,
    vendorSpendAgg,
    vendorSpend12MoAgg,
    totalSpendAgg,
  ] = await Promise.all([
    prisma.contract.count({ where: { AND: [owned, effectiveStatusWhere("active", now)] } }),
    prisma.contract.count({ where: owned }),
    prisma.contract.aggregate({
      where: primary,
      _sum: { totalValue: true },
    }),
    prisma.rebate.findMany({
      where: { contract: primary },
      select: {
        rebateEarned: true,
        payPeriodEnd: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    }),
    prisma.contract.groupBy({
      by: ["facilityId"],
      where: {
        AND: [
          owned,
          { facilityId: { not: null } },
          { OR: [effectiveStatusWhere("active", now), effectiveStatusWhere("expiring", now)] },
        ],
      },
    }),
    prisma.cOGRecord.aggregate({
      where: { vendorId },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        vendorId,
        transactionDate: { gte: trailing12MoStart, lte: now },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      _sum: { extendedPrice: true },
    }),
  ])

  const vendorCogSpend = Number(vendorSpendAgg._sum.extendedPrice ?? 0)
  const vendorCogSpend12Mo = Number(vendorSpend12MoAgg._sum.extendedPrice ?? 0)
  const totalCogSpend = Number(totalSpendAgg._sum.extendedPrice ?? 0)
  const marketSharePercent =
    totalCogSpend > 0 ? (vendorCogSpend / totalCogSpend) * 100 : 0

  const pendingCount = await prisma.pendingContract.count({
    where: {
      AND: [
        { vendorId, status: "submitted" },
        pendingContractDivisionVisibleWhere(divisionIds),
      ],
    },
  }).catch(() => 0)

  const lifetimeSales =
    vendorCogSpend > 0
      ? vendorCogSpend
      : Number(contractAgg._sum.totalValue ?? 0)
  const salesTrailing12Mo =
    vendorCogSpend > 0 ? vendorCogSpend12Mo : lifetimeSales

  const totalRebatesSplit = splitEarnedRebatesLifetime(rebateRows)

  return serialize({
    activeContracts,
    totalContracts: totalContracts + pendingCount,
    salesTrailing12Mo,
    totalSpend: lifetimeSales,
    totalRebates: totalRebatesSplit.total,
    totalRebatesSplit,
    activeFacilities: activeFacilities.length,
    marketSharePercent,
  })
}

export interface VendorMarketShareCategoryRow {
  category: string
  share: number
}

export interface VendorMarketShareByCategoryResult {
  rows: VendorMarketShareCategoryRow[]
  uncategorizedSpend: number
  totalVendorSpend: number
}

export async function getVendorMarketShareByCategory(
  _vendorId?: string,
): Promise<VendorMarketShareByCategoryResult> {
  const { vendor: sessionVendor } = await requireVendorDivisionScope()
  const vendorId = sessionVendor.id

  const vendorFacilityRows = await prisma.cOGRecord.findMany({
    where: { vendorId },
    select: { facilityId: true },
    distinct: ["facilityId"],
  })
  const facilityIds = vendorFacilityRows.map((r) => r.facilityId)

  if (facilityIds.length === 0) {
    return serialize({ rows: [], uncategorizedSpend: 0, totalVendorSpend: 0 })
  }

  const cogRows = await prisma.cOGRecord.findMany({
    where: { facilityId: { in: facilityIds } },
    select: {
      facilityId: true,
      vendorId: true,
      category: true,
      extendedPrice: true,
      contractId: true,
    },
  })

  const contractIds = Array.from(
    new Set(cogRows.map((r) => r.contractId).filter((v): v is string => !!v)),
  )
  const contractCategoryMap = await loadContractCategoryMap(contractIds)

  const categoryMaps = await loadConfirmedCategoryMapsForFacilities(facilityIds)

  const computed = computeCategoryMarketShare({
    rows: applyFacilityCategoryMaps(cogRows, contractCategoryMap, categoryMaps),
    contractCategoryMap,
    vendorId,
  })

  const rows: VendorMarketShareCategoryRow[] = computed.rows
    .slice(0, 5)
    .map((r) => ({
      category:
        r.category.length > 15 ? r.category.substring(0, 12) + "..." : r.category,
      share: r.sharePct,
    }))

  return serialize({
    rows,
    uncategorizedSpend: computed.uncategorizedSpend,
    totalVendorSpend: computed.totalVendorSpend,
  })
}

export async function getVendorContractStatusBreakdown(_vendorId?: string) {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()
  const owned = contractsOwnedByVendor(sessionVendor.id, divisionIds)

  const now = new Date()
  const [active, pending, expired] = await Promise.all([
    prisma.contract.count({
      where: { AND: [owned, effectiveStatusWhere("active", now)] },
    }),
    prisma.contract.count({
      where: { AND: [owned, { status: { in: ["pending", "draft"] } }] },
    }),
    prisma.contract.count({
      where: {
        AND: [
          owned,
          { OR: [effectiveStatusWhere("expired", now), effectiveStatusWhere("expiring", now)] },
        ],
      },
    }),
  ])

  return serialize({ active, pending, expired })
}

export async function getVendorRecentContracts(_vendorId?: string) {
  const { vendor: sessionVendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: contractsOwnedByVendor(sessionVendor.id, divisionIds),
    orderBy: { updatedAt: "desc" },
    take: 3,
    select: {
      id: true,
      name: true,
      status: true,
      facility: { select: { name: true } },
    },
  })

  const primaryIds =
    contracts.length === 0
      ? new Set<string>()
      : new Set(
          (
            await prisma.contract.findMany({
              where: {
                AND: [
                  { id: { in: contracts.map((c) => c.id) } },
                  contractsPrimaryOwnedByVendor(sessionVendor.id, divisionIds),
                ],
              },
              select: { id: true },
            })
          ).map((c) => c.id),
        )

  return serialize(
    contracts.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      facilityName: c.facility?.name ?? "Multiple Facilities",
      financialsRestricted: !primaryIds.has(c.id),
    }))
  )
}

export async function getVendorSpendTrend(input: {
  vendorId?: string
  dateFrom: string
  dateTo: string
}) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const vendorId = vendor.id
  const { dateFrom, dateTo } = input
  const from = new Date(dateFrom)
  const to = new Date(dateTo)

  const [cogRows, rebateRows] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        vendorId,
        transactionDate: { gte: from, lte: to },
      },
      select: { transactionDate: true, extendedPrice: true },
    }),
    prisma.rebate.findMany({
      where: {
        contract: contractsPrimaryOwnedByVendor(vendorId, divisionIds),
        payPeriodEnd: { gte: from, lte: to },
      },
      select: { payPeriodEnd: true, rebateEarned: true },
    }),
  ])

  const monthMap = new Map<string, { spend: number; rebate: number }>()

  for (const r of cogRows) {
    const key = r.transactionDate.toISOString().slice(0, 7)
    const entry = monthMap.get(key) ?? { spend: 0, rebate: 0 }
    entry.spend += Number(r.extendedPrice ?? 0)
    monthMap.set(key, entry)
  }

  for (const r of rebateRows) {
    if (!r.payPeriodEnd) continue
    const key = r.payPeriodEnd.toISOString().slice(0, 7)
    const entry = monthMap.get(key) ?? { spend: 0, rebate: 0 }
    entry.rebate += Number(r.rebateEarned ?? 0)
    monthMap.set(key, entry)
  }

  return serialize(
    Array.from(monthMap.entries())
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([month, data]) => ({
        month,
        spend: data.spend,
        rebate: data.rebate,
      })),
  )
}
