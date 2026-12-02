import { prisma } from "@/lib/db"

export async function resolveCategoryIdsToNames(
  ids: string[] | null | undefined,
): Promise<string[]> {
  if (!ids || ids.length === 0) return []
  const unique = Array.from(new Set(ids))
  const rows = await prisma.productCategory.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  })
  if (rows.length === 0) {
    return unique
  }
  const byId = new Map(rows.map((r) => [r.id, r.name] as const))
  return unique.map((x) => byId.get(x) ?? x)
}
