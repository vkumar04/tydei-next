"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import {
  computeCategoryMarketShare,
  effectiveCategoryOf,
} from "@/lib/contracts/market-share-filter"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import {
  applyFacilityCategoryMaps,
  loadConfirmedCategoryMapsForFacilities,
} from "@/lib/categories/resolve"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export interface ContractMetricsInput {
  contractId?: string
  vendorId?: string
  productCategories?: string[]
  effectiveDate?: string | Date
  expirationDate?: string | Date
}

export interface ContractMetricsResult {
  complianceRate: number | null
  currentMarketShare: number | null
  cogRowsTotal: number
  cogRowsOnContract: number
  vendorSpendInCategories: number
  totalSpendInCategories: number
  windowStart: string
  windowEnd: string
}

export async function computeContractMetrics(
  input: ContractMetricsInput,
): Promise<ContractMetricsResult> {
  const { facility } = await requireFacility()

  let vendorIds: string[] = input.vendorId ? [input.vendorId] : []
  let categories = input.productCategories ?? []
  let windowStart: Date
  let windowEnd: Date
  let scopeFacilityIds: string[] = [facility.id]

  if (input.contractId) {
    const contract = await prisma.contract.findFirstOrThrow({
      where: contractOwnershipWhere(input.contractId, facility.id),
      select: {
        facilityId: true,
        contractFacilities: { select: { facilityId: true } },
        vendorId: true,
        additionalVendorIds: true,
        effectiveDate: true,
        expirationDate: true,
        productCategory: { select: { name: true } },
        terms: { select: { categories: true, appliesTo: true } },
        contractCategories: {
          select: { productCategory: { select: { name: true } } },
        },
      },
    })
    vendorIds = contractVendorIds(contract)
    scopeFacilityIds = contractAccrualFacilityIds(contract, facility.id)
    const cats = new Set<string>()
    if (contract.productCategory?.name) cats.add(contract.productCategory.name)
    for (const cc of contract.contractCategories) {
      if (cc.productCategory?.name) cats.add(cc.productCategory.name)
    }
    for (const t of contract.terms) {
      for (const c of t.categories) cats.add(c)
    }
    categories = Array.from(cats)
    windowStart = contract.effectiveDate
    windowEnd = contract.expirationDate
  } else {
    if (vendorIds.length === 0) {
      throw new Error("vendorId is required when contractId is not provided")
    }
    windowStart = input.effectiveDate
      ? new Date(input.effectiveDate)
      : new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)
    windowEnd = input.expirationDate
      ? new Date(input.expirationDate)
      : new Date()
  }

  const today = new Date()
  if (windowEnd > today) windowEnd = today

  const fiveYearsAgo = new Date(today)
  fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5)
  if (windowStart < fiveYearsAgo) windowStart = fiveYearsAgo

  const baseWhere = {
    ...cogFacilityWhere(scopeFacilityIds),
    transactionDate: { gte: windowStart, lte: windowEnd },
  }
  const categoryClause =
    categories.length > 0
      ? { category: { in: categories } }
      : null

  if (vendorIds.length === 0 || !categoryClause) {
    return {
      complianceRate: null,
      currentMarketShare: null,
      cogRowsTotal: 0,
      cogRowsOnContract: 0,
      vendorSpendInCategories: 0,
      totalSpendInCategories: 0,
      windowStart: windowStart.toISOString(),
      windowEnd: windowEnd.toISOString(),
    }
  }

  const cogRowsForMetrics = await prisma.cOGRecord.findMany({
    where: baseWhere,
    select: {
      facilityId: true,
      vendorId: true,
      category: true,
      extendedPrice: true,
      contractId: true,
      matchStatus: true,
    },
  })

  const contractIdsInWindow = Array.from(
    new Set(
      cogRowsForMetrics
        .map((r) => r.contractId)
        .filter((v): v is string => !!v),
    ),
  )
  const contractCategoryRows =
    contractIdsInWindow.length > 0
      ? await prisma.contract.findMany({
          where: { id: { in: contractIdsInWindow } },
          select: {
            id: true,
            productCategory: { select: { name: true } },
          },
        })
      : []
  const contractCategoryMap = new Map<string, string | null>(
    contractCategoryRows.map((c) => [c.id, c.productCategory?.name ?? null]),
  )

  const categoryMaps = await loadConfirmedCategoryMapsForFacilities(scopeFacilityIds)
  const mappedRows = applyFacilityCategoryMaps(
    cogRowsForMetrics,
    contractCategoryMap,
    categoryMaps,
  )
  const msComputed = computeCategoryMarketShare({
    rows: mappedRows,
    contractCategoryMap,
    vendorId: vendorIds,
  })
  const vendorIdSet = new Set(vendorIds)
  const canonicalScopeSet = new Set(categories.map(canonicalizeCategoryName))
  let vendorSpendInCategories = 0
  let totalSpendInCategories = 0
  for (const row of msComputed.rows) {
    if (!canonicalScopeSet.has(canonicalizeCategoryName(row.category))) continue
    vendorSpendInCategories += row.vendorSpend
    totalSpendInCategories += row.categoryTotal
  }

  let cogRowsTotal = 0
  let cogRowsOnContract = 0
  for (const row of mappedRows) {
    if (!row.vendorId || !vendorIdSet.has(row.vendorId)) continue
    const cat = effectiveCategoryOf(row, contractCategoryMap)
    if (!cat || !canonicalScopeSet.has(canonicalizeCategoryName(cat))) continue
    cogRowsTotal++
    if (row.matchStatus === "on_contract") cogRowsOnContract++
  }

  const complianceRate =
    cogRowsTotal > 0
      ? Math.round((cogRowsOnContract / cogRowsTotal) * 1000) / 10
      : null

  const currentMarketShare =
    totalSpendInCategories > 0
      ? Math.round(
          (vendorSpendInCategories / totalSpendInCategories) * 1000,
        ) / 10
      : null

  return {
    complianceRate,
    currentMarketShare,
    cogRowsTotal,
    cogRowsOnContract,
    vendorSpendInCategories,
    totalSpendInCategories,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
  }
}
