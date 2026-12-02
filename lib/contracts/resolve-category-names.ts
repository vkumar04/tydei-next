import { prisma } from "@/lib/db"
import { categoryVisibleWhere } from "@/lib/categories/category-scope"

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
