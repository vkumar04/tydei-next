import { prisma } from "@/lib/db"
import { contractLifecycleBoundaries } from "@/lib/contracts/lifecycle-status"

export interface ExpireContractsResult {
  expiring: number
  expired: number
}

export async function expireContracts(now: Date = new Date()): Promise<ExpireContractsResult> {
  const { expiredOnOrBefore, windowEnd } = contractLifecycleBoundaries(now)
  return prisma.$transaction(async (tx) => {
    const expired = await tx.contract.updateMany({
      where: {
        status: { in: ["active", "expiring"] },
        expirationDate: { lte: expiredOnOrBefore },
      },
      data: { status: "expired" },
    })
    const expiring = await tx.contract.updateMany({
      where: {
        status: "active",
        expirationDate: { gt: expiredOnOrBefore, lte: windowEnd },
      },
      data: { status: "expiring" },
    })
    return { expiring: expiring.count, expired: expired.count }
  })
}
