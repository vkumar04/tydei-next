"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { serialize } from "@/lib/serialize"
import { loadConfirmedCategoryMap } from "@/lib/categories/resolve"
import { mappedCategoryUniverse } from "@/lib/contracts/mapped-category-universe"
import {
  computeCategoryMarketShare,
  type MarketShareResult,
  type MarketShareRow,
} from "@/lib/contracts/market-share-filter"

export type CategoryMarketShareRow = MarketShareRow
export type CategoryMarketShareResult = MarketShareResult

export async function getCategoryMarketShareForVendor(input: {
  vendorId: string
  monthsBack?: number
  contractId?: string
}): Promise<CategoryMarketShareResult> {
  try {
    const { facility } = await requireFacility()
    const months = input.monthsBack ?? 12
    const since = new Date()
    since.setMonth(since.getMonth() - months)

    const commitmentByCategory = new Map<string, number>()
    let numeratorVendorIds: string | string[] = input.vendorId
    if (input.contractId) {
      const c = await prisma.contract.findFirst({
        where: contractOwnershipWhere(input.contractId, facility.id),
        select: {
          marketShareCommitmentByCategory: true,
          vendorId: true,
          additionalVendorIds: true,
        },
      })
      if (c) {
        const groupIds = contractVendorIds(c)
        if (groupIds.includes(input.vendorId)) numeratorVendorIds = groupIds
      }
      const raw = c?.marketShareCommitmentByCategory
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (
            entry &&
            typeof entry === "object" &&
            "category" in entry &&
            "commitmentPct" in entry &&
            typeof (entry as Record<string, unknown>).category === "string" &&
            typeof (entry as Record<string, unknown>).commitmentPct === "number"
          ) {
            commitmentByCategory.set(
              (entry as { category: string }).category,
              (entry as { commitmentPct: number }).commitmentPct,
            )
          }
        }
      }
    }

    const cogRows = await prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: since, lte: new Date() },
      },
      select: {
        vendorId: true,
        category: true,
        extendedPrice: true,
        contractId: true,
      },
    })

    const contractIds = Array.from(
      new Set(cogRows.map((r) => r.contractId).filter((v): v is string => !!v)),
    )
    const contractCategoryRows =
      contractIds.length > 0
        ? await prisma.contract.findMany({
            where: { id: { in: contractIds } },
            select: {
              id: true,
              productCategory: { select: { name: true } },
            },
          })
        : []
    const contractCategoryMap = new Map<string, string | null>(
      contractCategoryRows.map((c) => [c.id, c.productCategory?.name ?? null]),
    )

    const [confirmedCategoryMap, displayUniverse] = await Promise.all([
      loadConfirmedCategoryMap(facility.id),
      mappedCategoryUniverse(facility.id),
    ])

    const computed = computeCategoryMarketShare({
      rows: cogRows,
      contractCategoryMap,
      vendorId: numeratorVendorIds,
      commitmentByCategory,
      confirmedCategoryMap,
      displayCategoryUniverse: displayUniverse,
    })

    return serialize(computed)
  } catch (err) {
    console.error("[getCategoryMarketShareForVendor]", err, {
      vendorId: input.vendorId,
    })
    throw err
  }
}
