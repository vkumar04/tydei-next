import { UserFacingError } from "@/lib/action-result"
import type { Prisma } from "@/lib/generated/prisma/client"
import { lockVendorDivisionRows } from "@/lib/divisions/division-row-lock"

export async function assertDivisionsDeletable(
  client: Prisma.TransactionClient,
  vendorId: string,
  divisionIds: string[],
): Promise<void> {
  if (divisionIds.length === 0) return
  await lockVendorDivisionRows(client, vendorId, divisionIds, "update")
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
  const hasContracts = rows.some((r) => r._count.contracts > 0)
  const hasSubmissions = rows.some((r) => r._count.pendingContracts > 0)
  const hasProspective = rows.some(
    (r) =>
      r._count.dividendProposals > 0 ||
      r._count.payorVolumeDatasets > 0 ||
      r._count.proformaStatements > 0,
  )
  const steps: string[] = []
  if (hasContracts) steps.push("move its contracts to another division from the contract page")
  if (hasSubmissions) steps.push("withdraw or delete its pending submissions")
  if (hasProspective) {
    steps.push("delete its dividend proposals, payor volume datasets and P&L statements on the Prospective page (Dividend / DCF tab)")
  }
  const next =
    steps.length <= 1 ? steps.join("") : `${steps.slice(0, -1).join(", ")}, and ${steps[steps.length - 1]}`
  throw new UserFacingError(
    `Cannot delete a division that still has contracts or prospective data assigned: ${detail}. First ${next}.`,
  )
}
