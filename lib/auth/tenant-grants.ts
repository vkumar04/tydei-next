import type { Prisma } from "@/lib/generated/prisma/client"

export async function clearTenantGrants(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.facilityAssignment.deleteMany({ where: { userId } })
  await tx.divisionMember.deleteMany({ where: { userId } })
}
