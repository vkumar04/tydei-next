import { UserFacingError } from "@/lib/action-result"
import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"

type Client = typeof prisma | Prisma.TransactionClient

export async function assertDivisionsDeletable(
  client: Client,
  vendorId: string,
  divisionIds: string[],
): Promise<void> {
  if (divisionIds.length === 0) return
  const rows = await client.vendorDivision.findMany({
    where: { id: { in: divisionIds }, vendorId },
    select: {
      name: true,
      _count: { select: { contracts: true, pendingContracts: true } },
    },
    orderBy: { name: "asc" },
  })
  const blocked = rows.filter((r) => r._count.contracts > 0 || r._count.pendingContracts > 0)
  if (blocked.length === 0) return
  const detail = blocked
    .map((r) => {
      const parts: string[] = []
      if (r._count.contracts > 0) parts.push(`${r._count.contracts} contract(s)`)
      if (r._count.pendingContracts > 0) parts.push(`${r._count.pendingContracts} submission(s)`)
      return `"${r.name}" (${parts.join(", ")})`
    })
    .join("; ")
  throw new UserFacingError(
    `Cannot delete a division that still has contracts assigned: ${detail}. Reassign them to another division first.`,
  )
}
