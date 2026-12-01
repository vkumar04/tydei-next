import { prisma } from "@/lib/db"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"

export async function facilityCogCategoryUniverse(
  facilityIds: string | readonly string[],
): Promise<string[]> {
  let rows: Array<{ category: string | null }>
  try {
    rows = (await prisma.cOGRecord.groupBy({
      by: ["category"],
      where: cogFacilityWhere(facilityIds),
      _count: true,
    })) as unknown as Array<{ category: string | null }>
  } catch {
    return []
  }
  if (!Array.isArray(rows)) return []
  return Array.from(
    new Set(
      rows
        .map((r) => r.category)
        .filter((c): c is string => c != null && c.length > 0),
    ),
  )
}
