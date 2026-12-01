import { prisma } from "@/lib/db"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { buildUnionCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import type { VendorSpendMap } from "@/lib/rebate-optimizer/engine"

export interface OptimizerSpendContract {
  id: string
  vendorId: string | null
  additionalVendorIds?: string[] | null
  terms: ReadonlyArray<{
    appliesTo?: string | null
    categories?: string[] | null
  }>
}

export async function loadOptimizerSpendMap(
  facilityId: string,
  contracts: readonly OptimizerSpendContract[],
  now: Date = new Date(),
): Promise<VendorSpendMap> {
  const { start: trailing12MoStart } = getTrailing12MonthWindow(now)

  const allVendorIds = Array.from(
    new Set(contracts.flatMap((c) => contractVendorIds(c))),
  )
  const spendByVendor = new Map<string, number>()
  if (allVendorIds.length > 0) {
    const spendRows = await prisma.cOGRecord.groupBy({
      by: ["vendorId"],
      where: {
        facilityId,
        vendorId: { in: allVendorIds },
        transactionDate: { gte: trailing12MoStart, lte: now },
      },
      _sum: { extendedPrice: true },
    })
    for (const row of spendRows) {
      if (!row.vendorId) continue
      spendByVendor.set(row.vendorId, Number(row._sum.extendedPrice ?? 0))
    }
  }
  const entries: Array<[string, number]> = []
  for (const c of contracts) {
    if (!c.vendorId) continue
    const groupSpend = contractVendorIds(c).reduce(
      (sum, vid) => sum + (spendByVendor.get(vid) ?? 0),
      0,
    )
    entries.push([c.vendorId, groupSpend])
  }

  const cogUniverse = await facilityCogCategoryUniverse(facilityId)
  const scopedContracts: Array<{
    id: string
    vendorIds: string[]
    categories: Set<string>
  }> = []
  for (const c of contracts) {
    if (!c.vendorId) continue
    const termScopes = c.terms.map((t) => ({
      appliesTo: t.appliesTo,
      categories: t.categories,
    }))
    const unionWhere = buildUnionCategoryWhereClause(termScopes, cogUniverse)
    const cats = unionWhere.category?.in
    if (!cats || cats.length === 0) continue
    scopedContracts.push({
      id: c.id,
      vendorIds: contractVendorIds(c),
      categories: new Set(cats),
    })
  }
  if (scopedContracts.length > 0) {
    const scopedVendorIds = Array.from(
      new Set(scopedContracts.flatMap((s) => s.vendorIds)),
    )
    const scopedCategories = Array.from(
      new Set(scopedContracts.flatMap((s) => Array.from(s.categories))),
    )
    const scopedRows = await prisma.cOGRecord.groupBy({
      by: ["vendorId", "category"],
      where: {
        facilityId,
        vendorId: { in: scopedVendorIds },
        category: { in: scopedCategories },
        transactionDate: { gte: trailing12MoStart, lte: now },
      },
      _sum: { extendedPrice: true },
    })
    const byVendorCategory = new Map<string, number>()
    for (const r of scopedRows) {
      if (!r.vendorId || !r.category) continue
      byVendorCategory.set(
        `${r.vendorId}::${r.category}`,
        Number(r._sum.extendedPrice ?? 0),
      )
    }
    for (const s of scopedContracts) {
      let sum = 0
      for (const vid of s.vendorIds) {
        for (const cat of s.categories) {
          sum += byVendorCategory.get(`${vid}::${cat}`) ?? 0
        }
      }
      entries.push([`contract:${s.id}`, sum])
    }
  }
  return new Map(entries)
}

export function contractSpendFromMap(
  spendMap: VendorSpendMap,
  contract: { id: string; vendorId: string | null },
): number {
  return (
    spendMap.get(`contract:${contract.id}`) ??
    (contract.vendorId ? spendMap.get(contract.vendorId) : undefined) ??
    0
  )
}
