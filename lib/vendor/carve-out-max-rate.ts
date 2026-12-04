import "server-only"
import { prisma } from "@/lib/db"

export async function loadCarveOutMaxFractions(
  contractIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (contractIds.length === 0) return out
  const rows = await prisma.contractPricing.groupBy({
    by: ["contractId"],
    where: { contractId: { in: [...contractIds] }, carveOutPercent: { gt: 0 } },
    _max: { carveOutPercent: true },
  })
  for (const row of rows) {
    const max = Number(row._max?.carveOutPercent ?? 0)
    if (Number.isFinite(max) && max > 0) out.set(row.contractId, max)
  }
  return out
}
