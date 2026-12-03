import { requireVendor } from "@/lib/actions/auth"
import { getCurrentAccessContext } from "@/lib/actions/auth-permissions"
import { vendorDivisionIdsForTier } from "@/lib/divisions/division-ids-for-tier"

export async function callerVendorDivisionIds(
  userId: string,
  vendorId: string,
): Promise<string[] | undefined> {
  const ctx = await getCurrentAccessContext()
  return vendorDivisionIdsForTier(userId, vendorId, ctx?.tier ?? null)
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
