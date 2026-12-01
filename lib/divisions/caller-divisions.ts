import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"

export async function callerVendorDivisionIds(
  userId: string,
  vendorId: string,
): Promise<string[] | undefined> {
  const ctx = await getCurrentAccessContext()
  if (ctx?.tier === "super") return undefined

  const divisionCount = await prisma.vendorDivision.count({ where: { vendorId } })
  if (divisionCount === 0) return undefined

  const attached = await prisma.divisionMember.findMany({
    where: { userId, division: { vendorId } },
    select: { divisionId: true },
  })
  return attached.map((d) => d.divisionId)
}

export async function requireVendorDivisionScope() {
  const session = await requireVendor()
  const divisionIds = await callerVendorDivisionIds(session.user.id, session.vendor.id)
  return { ...session, divisionIds }
}

export async function divisionScopeWhere(
  divisionIds: string[] | undefined,
): Promise<{ vendorDivisionId?: { in: string[] } }> {
  if (divisionIds === undefined) return {}
  return { vendorDivisionId: { in: divisionIds } }
}
