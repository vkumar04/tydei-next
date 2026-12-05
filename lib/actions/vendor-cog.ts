"use server"

import { requireVendor } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { callerVendorDivisionIds } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import { serialize } from "@/lib/serialize"
import { vendorCogScopedByDivisions } from "@/lib/contracts/vendor-cog-scope"
import { recomputeVendorCogPerDivision } from "@/lib/cog/vendor-cog-recompute"
import { insensitiveContains } from "@/lib/db/insensitive-equals"
import type { COGMatchStatus } from "@/lib/generated/prisma/client"

export interface VendorCogRecordRow {
  id: string
  vendorDivisionId: string | null
  vendorName: string | null
  inventoryNumber: string
  inventoryDescription: string
  vendorItemNo: string | null
  manufacturerNo: string | null
  poNumber: string | null
  unitCost: number
  extendedPrice: number | null
  quantity: number
  transactionDate: string
  category: string | null
  isOnContract: boolean
  matchStatus: COGMatchStatus
  createdAt: string
}

export interface VendorCogFilters {
  search?: string
  category?: string
  limit?: number
}

export interface VendorCogStats {
  totalRecords: number
  totalSpend: number
  onContractCount: number
  categoryCount: number
  latestTransactionDate: string | null
}

export async function getVendorCogRecords(
  filters: VendorCogFilters = {},
): Promise<VendorCogRecordRow[]> {
  const session = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(
    session.user.id,
    session.vendor.id,
  )

  const where = vendorCogScopedByDivisions(session.vendor.id, divisionIds)

  if (filters.category) {
    where.category = filters.category
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim()
    where.OR = [
      { inventoryNumber: insensitiveContains(q) },
      { inventoryDescription: insensitiveContains(q) },
      { vendorItemNo: insensitiveContains(q) },
    ]
  }

  const rows = await prisma.vendorCogRecord.findMany({
    where,
    orderBy: { transactionDate: "desc" },
    take: filters.limit ?? 100,
    select: {
      id: true,
      vendorDivisionId: true,
      vendorName: true,
      inventoryNumber: true,
      inventoryDescription: true,
      vendorItemNo: true,
      manufacturerNo: true,
      poNumber: true,
      unitCost: true,
      extendedPrice: true,
      quantity: true,
      transactionDate: true,
      category: true,
      isOnContract: true,
      matchStatus: true,
      createdAt: true,
    },
  })

  return serialize(rows) as unknown as VendorCogRecordRow[]
}

export async function getVendorCogStats(): Promise<VendorCogStats> {
  const session = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(
    session.user.id,
    session.vendor.id,
  )
  const where = vendorCogScopedByDivisions(session.vendor.id, divisionIds)

  const [agg, onContractCount, distinctCategories, latest] = await Promise.all([
    prisma.vendorCogRecord.aggregate({
      where,
      _count: { _all: true },
      _sum: { extendedPrice: true },
    }),
    prisma.vendorCogRecord.count({
      where: { ...where, matchStatus: { in: ["on_contract", "price_variance"] } },
    }),
    prisma.vendorCogRecord.findMany({
      where: { ...where, category: { not: null } },
      distinct: ["category"],
      select: { category: true },
    }),
    prisma.vendorCogRecord.findFirst({
      where,
      orderBy: { transactionDate: "desc" },
      select: { transactionDate: true },
    }),
  ])

  return {
    totalRecords: agg._count._all,
    totalSpend: agg._sum.extendedPrice ? Number(agg._sum.extendedPrice) : 0,
    onContractCount,
    categoryCount: distinctCategories.filter((c) => c.category).length,
    latestTransactionDate: latest?.transactionDate
      ? latest.transactionDate.toISOString()
      : null,
  }
}

export async function recomputeVendorCogMatches(): Promise<{
  total: number
  onContract: number
}> {
  await requireCanMutate()
  const session = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(
    session.user.id,
    session.vendor.id,
  )
  const summary = await recomputeVendorCogPerDivision(session.vendor.id, divisionIds)
  return { total: summary.total, onContract: summary.onContract }
}
