import { prisma } from "@/lib/db"

export async function loadContractCategoryMap(
  contractIds: string[],
): Promise<Map<string, string | null>> {
  if (contractIds.length === 0) return new Map()
  const rows = await prisma.contract.findMany({
    where: { id: { in: contractIds } },
    select: { id: true, productCategory: { select: { name: true } } },
  })
  return new Map(rows.map((c) => [c.id, c.productCategory?.name ?? null]))
}
