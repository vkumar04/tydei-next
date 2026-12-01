import { prisma } from "@/lib/db"
import { loadConfirmedCategoryMap } from "@/lib/categories/resolve"

export async function mappedCategoryUniverse(
  facilityId: string,
): Promise<string[]> {
  const [confirmedMap, pricing] = await Promise.all([
    loadConfirmedCategoryMap(facilityId),
    prisma.contractPricing.findMany({
      where: { contract: { facilityId } },
      select: { category: true },
      distinct: ["category"],
    }),
  ])

  const out = new Set<string>()
  for (const target of confirmedMap.values()) {
    const t = target.trim()
    if (t) out.add(t)
  }
  for (const p of pricing) {
    const c = p.category?.trim()
    if (c) out.add(c)
  }
  return [...out]
}
