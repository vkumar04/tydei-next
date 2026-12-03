import { prisma } from "@/lib/db"
import { getActiveSessionWithMembership } from "@/lib/auth/active-session"
import { vendorDivisionIdsForTier } from "@/lib/divisions/division-ids-for-tier"
import {
  pendingContractDivisionVisibleWhere,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"

export type VendorContractRoute =
  | { kind: "contract"; id: string }
  | { kind: "pending"; id: string }

export type VendorContractRouteMatch = VendorContractRoute | { kind: "malformed" }

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

const CONTRACT_ROUTE = /^\/vendor\/contracts\/([^/]+)(?:\/edit)?\/?$/
const PENDING_ROUTE = /^\/vendor\/contracts\/pending\/([^/]+)(?:\/edit)?\/?$/
const RESERVED_SEGMENTS = new Set(["new", "pending"])

export function matchVendorContractRoute(
  pathname: string,
): VendorContractRouteMatch | null {
  const pending = PENDING_ROUTE.exec(pathname)
  if (pending) {
    const id = decodeSegment(pending[1])
    return id === null ? { kind: "malformed" } : { kind: "pending", id }
  }
  const contract = CONTRACT_ROUTE.exec(pathname)
  if (contract && !RESERVED_SEGMENTS.has(contract[1])) {
    const id = decodeSegment(contract[1])
    return id === null ? { kind: "malformed" } : { kind: "contract", id }
  }
  return null
}

export function isDocumentNavigation(method: string, headers: Headers): boolean {
  if (method !== "GET") return false
  if (headers.has("next-action") || headers.has("rsc") || headers.has("next-router-prefetch")) {
    return false
  }
  const purpose = headers.get("sec-purpose") ?? headers.get("purpose") ?? ""
  return !purpose.includes("prefetch")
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
  const active = await getActiveSessionWithMembership(requestHeaders)
  const vendorId = active?.membership.vendorId
  if (!active || !vendorId) return false
  const divisionIds = await vendorDivisionIdsForTier(
    active.session.user.id,
    vendorId,
    active.membership.accessTier ?? "user",
  )
  return !(await vendorContractExistsForCaller(vendorId, divisionIds, route))
}
