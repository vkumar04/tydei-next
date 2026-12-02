import { prisma } from "@/lib/db"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"

export async function divisionCategoryKeySet(
  divisionIds: string[] | undefined,
): Promise<Set<string> | null> {
  if (divisionIds === undefined) return null
  if (divisionIds.length === 0) return new Set()
  const divisions = await prisma.vendorDivision.findMany({
    where: { id: { in: divisionIds } },
    select: { categories: true },
  })
  const keys = new Set(
    divisions
      .flatMap((d) => d.categories)
      .map(canonicalizeCategoryName)
      .filter((k) => k !== ""),
  )
  return keys.size > 0 ? keys : null
}

export function categoryInDivisionScope(
  category: string | null | undefined,
  keys: Set<string> | null,
): boolean {
  if (keys === null) return true
  const canon = canonicalizeCategoryName(category ?? "")
  return canon !== "" && keys.has(canon)
}
