import { prisma } from "@/lib/db"
import type { AccessTier } from "@/lib/auth/permissions"

export async function vendorDivisionIdsForTier(
  userId: string,
  vendorId: string,
  tier: AccessTier | null,
): Promise<string[] | undefined> {
  if (tier === "super") return undefined

  const divisionCount = await prisma.vendorDivision.count({ where: { vendorId } })
  if (divisionCount === 0) return undefined

  const attached = await prisma.divisionMember.findMany({
    where: { userId, division: { vendorId } },
    select: { divisionId: true },
  })
  return attached.map((d) => d.divisionId)
}
