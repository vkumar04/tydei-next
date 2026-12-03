import { prisma } from "@/lib/db"
import { getActiveSession } from "@/lib/auth/active-session"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { vendorDivisionIdsForTier } from "@/lib/divisions/division-ids-for-tier"
import {
  pendingContractDivisionVisibleWhere,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"

export type VendorContractRoute =
  | { kind: "contract"; id: string }
  | { kind: "pending"; id: string }

const CONTRACT_ROUTE = /^\/vendor\/contracts\/([^/]+)(?:\/edit)?\/?$/
const PENDING_ROUTE = /^\/vendor\/contracts\/pending\/([^/]+)(?:\/edit)?\/?$/
const RESERVED_SEGMENTS = new Set(["new", "pending"])

export function matchVendorContractRoute(
  pathname: string,
): VendorContractRoute | null {
  const pending = PENDING_ROUTE.exec(pathname)
  if (pending) return { kind: "pending", id: decodeURIComponent(pending[1]) }
  const contract = CONTRACT_ROUTE.exec(pathname)
  if (contract && !RESERVED_SEGMENTS.has(contract[1])) {
    return { kind: "contract", id: decodeURIComponent(contract[1]) }
  }
  return null
}

export async function vendorContractExistsForCaller(
  vendorId: string,
  divisionIds: string[] | undefined,
  route: VendorContractRoute,
): Promise<boolean> {
  if (route.kind === "contract") {
    const row = await prisma.contract.findFirst({
      where: primaryContractOwnershipWhereVendor(route.id, vendorId, divisionIds),
      select: { id: true },
    })
    return row !== null
  }
  const row = await prisma.pendingContract.findFirst({
    where: {
      id: route.id,
      vendorId,
      AND: [pendingContractDivisionVisibleWhere(divisionIds)],
    },
    select: { id: true },
  })
  return row !== null
}

export async function vendorContractRouteMissing(
  requestHeaders: Headers,
  route: VendorContractRoute,
): Promise<boolean> {
  const session = await getActiveSession(requestHeaders)
  if (!session) return false
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    select: {
      accessTier: true,
      organization: { select: { vendor: { select: { id: true } } } },
    },
  })
  const vendorId = member?.organization?.vendor?.id
  if (!vendorId) return false
  const divisionIds = await vendorDivisionIdsForTier(
    session.user.id,
    vendorId,
    member.accessTier ?? "user",
  )
  return !(await vendorContractExistsForCaller(vendorId, divisionIds, route))
}
