import "server-only"
import { headers } from "next/headers"
import { auth } from "@/lib/auth-server"
import { prisma } from "@/lib/db"
import type { Facility, UserRole, Vendor } from "@/lib/generated/prisma/client"
import type { AccessTier } from "@/lib/auth/permissions"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { tenantIsUsable } from "@/lib/auth/tenant-access"

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>

export interface Principal {
  session: Session
  role: UserRole | null
  accessTier: AccessTier | null
  facility: Facility | null
  vendor: Vendor | null
}

export async function getSession(): Promise<Session | null> {
  "use cache: private"
  return auth.api.getSession({ headers: await headers() })
}

export type PrincipalDenial = "signed_out" | "deactivated" | "tenant_inactive"

export type PrincipalResolution =
  | { principal: Principal; denial: null }
  | { principal: null; denial: PrincipalDenial }

export async function resolvePrincipal(): Promise<PrincipalResolution> {
  "use cache: private"
  const session = await getSession()
  if (!session) return { principal: null, denial: "signed_out" }
  const [user, member] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, deactivatedAt: true },
    }),
    prisma.member.findFirst({
      ...primaryMembershipOf(session.user.id),
      select: {
        accessTier: true,
        organization: { select: { facility: true, vendor: true } },
      },
    }),
  ])
  if (!user) return { principal: null, denial: "signed_out" }
  if (user.deactivatedAt) return { principal: null, denial: "deactivated" }
  if (!tenantIsUsable(user.role, member?.organization)) {
    return { principal: null, denial: "tenant_inactive" }
  }
  return {
    principal: {
      session,
      role: user.role,
      accessTier: member?.accessTier ?? null,
      facility: member?.organization?.facility ?? null,
      vendor: member?.organization?.vendor ?? null,
    },
    denial: null,
  }
}

export async function getPrincipal(): Promise<Principal | null> {
  return (await resolvePrincipal()).principal
}
