import { prisma } from "@/lib/db"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import {
  categoryInDivisionScope,
  divisionCategoryKeySet,
} from "@/lib/divisions/category-scope"

export interface FacilityVendorCogRow {
  vendorItemNo: string | null
  extendedPrice: { toString(): string } | number | null
  quantity: number | null
  category: string | null
}

export async function loadFacilityCogForCallerVendor(input: {
  facilityId: string
  vendorId: string
  divisionIds: string[] | undefined
  start: Date
  end?: Date
}): Promise<FacilityVendorCogRow[]> {
  const [rows, divisionCategoryKeys] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: {
        facilityId: input.facilityId,
        vendorId: input.vendorId,
        transactionDate: { gte: input.start, ...(input.end ? { lte: input.end } : {}) },
      },
      select: {
        vendorItemNo: true,
        extendedPrice: true,
        quantity: true,
        category: true,
      },
    }),
    divisionCategoryKeySet(input.divisionIds),
  ])
  return rows.filter((r) => categoryInDivisionScope(r.category, divisionCategoryKeys))
}

export function filterRowsToCategories<T extends { category: string | null }>(
  rows: readonly T[],
  categories: readonly string[],
): T[] {
  const wanted = new Set(categories.map(canonicalizeCategoryName).filter((k) => k !== ""))
  if (wanted.size === 0) return [...rows]
  return rows.filter((r) => wanted.has(canonicalizeCategoryName(r.category ?? "")))
}

export function sumFacilityVendorSpend(rows: readonly FacilityVendorCogRow[]): number {
  let total = 0
  for (const r of rows) total += Number(r.extendedPrice ?? 0)
  return total
}
