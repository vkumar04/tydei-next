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
      _count: {
        select: {
          contracts: true,
          pendingContracts: true,
          dividendProposals: true,
          payorVolumeDatasets: true,
          proformaStatements: true,
        },
      },
    },
    orderBy: { name: "asc" },
  })
  const describe = (c: (typeof rows)[number]["_count"]): string[] => {
    const parts: string[] = []
    if (c.contracts > 0) parts.push(`${c.contracts} contract(s)`)
    if (c.pendingContracts > 0) parts.push(`${c.pendingContracts} submission(s)`)
    if (c.dividendProposals > 0) parts.push(`${c.dividendProposals} dividend proposal(s)`)
    if (c.payorVolumeDatasets > 0) parts.push(`${c.payorVolumeDatasets} payor volume dataset(s)`)
    if (c.proformaStatements > 0) parts.push(`${c.proformaStatements} P&L statement(s)`)
    return parts
  }
  const blocked = rows
    .map((r) => ({ name: r.name, parts: describe(r._count) }))
    .filter((r) => r.parts.length > 0)
  if (blocked.length === 0) return
  const detail = blocked.map((r) => `"${r.name}" (${r.parts.join(", ")})`).join("; ")
  throw new UserFacingError(
    `Cannot delete a division that still has contracts or prospective data assigned: ${detail}. Reassign or delete them first.`,
  )
}
