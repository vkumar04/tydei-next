import { notFound, redirect } from "next/navigation"
import { prisma } from "@/lib/db"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { can } from "@/lib/auth/permissions"

export async function redirectUnlessCanMutate(to: string): Promise<void> {
  const ctx = await getCurrentAccessContext()
  if (!ctx || !can("mutate", ctx)) redirect(to)
}

export async function notFoundUnlessFacilityContract(
  contractId: string,
  facilityId: string,
): Promise<void> {
  const visible = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facilityId),
    select: { id: true },
  })
  if (!visible) notFound()
}
