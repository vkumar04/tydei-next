import "server-only"
import { prisma } from "@/lib/db"
import { loadContractCategoryMap } from "@/lib/categories/contract-category-map"
import {
  applyFacilityCategoryMaps,
  loadConfirmedCategoryMapsForFacilities,
} from "@/lib/categories/resolve"
import {
  computeCategoryMarketShare,
  summarizeMarketShare,
  type MarketShareResult,
  type MarketShareSummary,
} from "@/lib/contracts/market-share-filter"

export interface MarketShareSpan {
  from?: Date
  to: Date
}

export interface VendorFacilityMarketShare extends MarketShareSummary {
  facilityId: string
}

export interface VendorMarketShareSnapshot {
  result: MarketShareResult
  summary: MarketShareSummary
  byFacility: VendorFacilityMarketShare[]
}

export async function loadVendorMarketShare(
  vendorId: string,
  span: MarketShareSpan,
  options: { facilityId?: string } = {},
): Promise<VendorMarketShareSnapshot> {
  const transactionDate = span.from
    ? { gte: span.from, lte: span.to }
    : { lte: span.to }

  const vendorFacilityIds = (
    await prisma.cOGRecord.findMany({
      where: { vendorId, transactionDate },
      select: { facilityId: true },
      distinct: ["facilityId"],
    })
  ).map((r) => r.facilityId)
  const facilityIds = options.facilityId
    ? vendorFacilityIds.filter((id) => id === options.facilityId)
    : vendorFacilityIds

  if (facilityIds.length === 0) {
    return {
      result: { rows: [], uncategorizedSpend: 0, totalVendorSpend: 0 },
      summary: { vendorSpend: 0, marketSpend: 0, sharePct: 0 },
      byFacility: [],
    }
  }

  const cogRows = await prisma.cOGRecord.findMany({
    where: { facilityId: { in: facilityIds }, transactionDate },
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
  const [contractCategoryMap, categoryMaps] = await Promise.all([
    loadContractCategoryMap(contractIds),
    loadConfirmedCategoryMapsForFacilities(facilityIds),
  ])
  const mapped = applyFacilityCategoryMaps(cogRows, contractCategoryMap, categoryMaps)

  const result = computeCategoryMarketShare({
    rows: mapped,
    contractCategoryMap,
    vendorId,
  })

  const rowsByFacility = new Map<string, typeof mapped>()
  for (const row of mapped) {
    const list = rowsByFacility.get(row.facilityId)
    if (list) list.push(row)
    else rowsByFacility.set(row.facilityId, [row])
  }
  const byFacility: VendorFacilityMarketShare[] = []
  for (const [facilityId, rows] of rowsByFacility) {
    const perFacility = computeCategoryMarketShare({
      rows,
      contractCategoryMap,
      vendorId,
    })
    const summary = summarizeMarketShare(perFacility.rows)
    if (summary.vendorSpend <= 0) continue
    byFacility.push({ facilityId, ...summary })
  }

  return { result, summary: summarizeMarketShare(result.rows), byFacility }
}
