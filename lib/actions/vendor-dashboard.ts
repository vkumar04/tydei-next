"use server"

import { prisma } from "@/lib/db"
import { cacheLife, cacheTag } from "next/cache"
import { vendorAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { floorToHour } from "@/lib/dates/floor-to-hour"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import {
  contractsOwnedByVendor,
  contractsPrimaryOwnedByVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { loadVendorContractTotals } from "@/lib/vendor/contract-totals"
import { serialize } from "@/lib/serialize"
import { loadVendorMarketShare } from "@/lib/vendor/market-share"
import type { VendorSalesBasis } from "@/lib/vendor/market-share-labels"
import {
  CAPITAL_SPLIT_CONTRACT_SELECT,
  loadTieInCapitalTargets,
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
    contractTotals,
    rebateRows,
    activeFacilities,
    vendorSpendAgg,
    vendorSpend12MoAgg,
    marketShare,
  ] = await Promise.all([
    prisma.contract.count({ where: { AND: [owned, effectiveStatusWhere("active", now)] } }),
    loadVendorContractTotals(vendorId, divisionIds, now),
    prisma.rebate.findMany({
      where: { contract: primary },
      select: {
        id: true,
        rebateEarned: true,
        payPeriodEnd: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    }).then((rows) => loadTieInCapitalTargets(prisma, rows, primary)),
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
      _count: { _all: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        vendorId,
        transactionDate: { gte: trailing12MoStart, lte: now },
      },
      _sum: { extendedPrice: true },
    }),
    loadVendorMarketShare(vendorId, { to: now }),
  ])

  const vendorCogSpend = Number(vendorSpendAgg._sum.extendedPrice ?? 0)
  const vendorCogSpend12Mo = Number(vendorSpend12MoAgg._sum.extendedPrice ?? 0)
  const marketSharePercent = marketShare.summary.sharePct

  const salesBasis: VendorSalesBasis =
    vendorSpendAgg._count._all > 0 ? "purchases" : "contract_value"
  const lifetimeSales =
    salesBasis === "purchases" ? vendorCogSpend : contractTotals.totalValue
  const salesTrailing12Mo =
    salesBasis === "purchases" ? vendorCogSpend12Mo : lifetimeSales

  const totalRebatesSplit = splitEarnedRebatesLifetime(rebateRows)

  return serialize({
    activeContracts,
    totalContracts: contractTotals.contractCount,
    submittedForReview: contractTotals.submittedForReview,
    salesBasis,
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

  const { result: computed } = await loadVendorMarketShare(vendorId, {
    to: new Date(),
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
