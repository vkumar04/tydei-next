import { prisma } from "@/lib/db"
import { CategoryNotAssignableError, categoryVisibleWhere } from "@/lib/categories/category-scope"

export async function resolveCategoryIdsToNames(
  ids: string[] | null | undefined,
  facilityId: string | null,
): Promise<string[]> {
  if (!ids || ids.length === 0) return []
  const unique = Array.from(new Set(ids))
  const rows = await prisma.productCategory.findMany({
    where: { AND: [{ id: { in: unique } }, categoryVisibleWhere(facilityId)] },
    select: { id: true, name: true },
  })
  if (rows.length === 0) {
    return unique
  }
  const byId = new Map(rows.map((r) => [r.id, r.name] as const))
  return unique.map((x) => byId.get(x) ?? x)
}

const CATEGORY_ID_SHAPE = /^c[a-z0-9]{20,32}$/

export async function resolveTermScopeCategories(
  ids: string[] | null | undefined,
  owningFacilityId: string | null,
): Promise<string[]> {
  const resolved = await resolveCategoryIdsToNames(ids, owningFacilityId)
  const unique = Array.from(new Set(ids ?? []))
  const unresolvedIds = unique.filter(
    (value, i) => CATEGORY_ID_SHAPE.test(value) && resolved[i] === value,
  )
  if (unresolvedIds.length > 0) throw new CategoryNotAssignableError(unresolvedIds)
  return resolved
}
