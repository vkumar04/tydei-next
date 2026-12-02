"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"

export interface FacilityCategorySpendVendor {
  vendorId: string
  vendorName: string
  spend: number
  sharePct: number
}

export interface FacilityCategorySpendRow {
  category: string
  totalSpend: number
  pctOfFacility: number
  vendorCount: number
  topVendors: FacilityCategorySpendVendor[]
}

export interface FacilityCategorySpendResult {
  rows: FacilityCategorySpendRow[]
  uncategorizedSpend: number
  facilityTotalSpend: number
}

export async function getFacilityCategorySpend(input: {
  monthsBack?: number
  topVendorsPerCategory?: number
} = {}): Promise<FacilityCategorySpendResult> {
  try {
    const { facility } = await requireFacility()
    const months = input.monthsBack ?? 12
    const topN = Math.max(1, Math.min(10, input.topVendorsPerCategory ?? 5))
    const since = new Date()
    since.setMonth(since.getMonth() - months)

    const rows = await prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: since },
      },
      select: {
        vendorId: true,
        category: true,
        extendedPrice: true,
      },
    })

    let uncategorizedSpend = 0
    let facilityTotalSpend = 0
    type VendorAgg = { spend: number }
    type CatBucket = {
      total: number
      byVendor: Map<string, VendorAgg>
      variants: Set<string>
    }
    const byCategory = new Map<string, CatBucket>()

    for (const r of rows) {
      const amt = Number(r.extendedPrice ?? 0)
      if (amt <= 0) continue
      facilityTotalSpend += amt
      if (!r.category) {
        uncategorizedSpend += amt
        continue
      }
      const key = canonicalizeCategoryName(r.category)
      if (!key) {
        uncategorizedSpend += amt
        continue
      }
      const bucket = byCategory.get(key) ?? {
        total: 0,
        byVendor: new Map<string, VendorAgg>(),
        variants: new Set<string>(),
      }
      bucket.total += amt
      bucket.variants.add(r.category)
      if (r.vendorId) {
        const v = bucket.byVendor.get(r.vendorId) ?? { spend: 0 }
        v.spend += amt
        bucket.byVendor.set(r.vendorId, v)
      }
      byCategory.set(key, bucket)
    }

    const vendorIds = new Set<string>()
    for (const bucket of byCategory.values()) {
      const sortedVendors = Array.from(bucket.byVendor.entries())
        .sort((a, b) => b[1].spend - a[1].spend)
        .slice(0, topN)
      for (const [vid] of sortedVendors) vendorIds.add(vid)
    }
    const vendorRows = vendorIds.size
      ? await prisma.vendor.findMany({
          where: { id: { in: [...vendorIds] } },
          select: { id: true, name: true, displayName: true },
        })
      : []
    const vendorNameById = new Map(
      vendorRows.map((v) => [v.id, v.displayName ?? v.name]),
    )

    const result: FacilityCategorySpendRow[] = []
    for (const bucket of byCategory.values()) {
      const sortedVendors = Array.from(bucket.byVendor.entries())
        .sort((a, b) => b[1].spend - a[1].spend)
        .slice(0, topN)
        .map(([vendorId, agg]) => ({
          vendorId,
          vendorName: vendorNameById.get(vendorId) ?? "Unknown vendor",
          spend: agg.spend,
          sharePct:
            bucket.total > 0 ? (agg.spend / bucket.total) * 100 : 0,
        }))
      let displayCategory = ""
      for (const v of bucket.variants) {
        if (
          !displayCategory ||
          v.length > displayCategory.length ||
          (v.length === displayCategory.length && v < displayCategory)
        ) {
          displayCategory = v
        }
      }
      result.push({
        category: displayCategory,
        totalSpend: bucket.total,
        pctOfFacility:
          facilityTotalSpend > 0
            ? (bucket.total / facilityTotalSpend) * 100
            : 0,
        vendorCount: bucket.byVendor.size,
        topVendors: sortedVendors,
      })
    }

    result.sort((a, b) => b.totalSpend - a.totalSpend)

    return serialize({
      rows: result,
      uncategorizedSpend,
      facilityTotalSpend,
    })
  } catch (err) {
    console.error("[getFacilityCategorySpend]", err)
    throw err
  }
}
