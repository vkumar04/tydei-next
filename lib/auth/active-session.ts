import { auth } from "@/lib/auth-server"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { tenantIsUsable } from "@/lib/auth/tenant-access"
import type { AccessTier } from "@/lib/auth/permissions"

export type ActiveSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>

export interface ActiveMembership {
  accessTier: AccessTier | null
  vendorId: string | null
}

async function loadSessionMembership(requestHeaders: Headers) {
  const session = await auth.api.getSession({ headers: requestHeaders })
  if (!session) return null
  const [user, member] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true, deactivatedAt: true },
    }),
    prisma.member.findFirst({
      ...primaryMembershipOf(session.user.id),
      select: {
        accessTier: true,
        organization: {
          select: {
            facility: { select: { status: true } },
            vendor: { select: { id: true, status: true } },
          },
        },
      },
    }),
  ])
  if (!user || user.deactivatedAt) return null
  return { session, user, member }
}

export async function getActiveSession(
  requestHeaders: Headers,
): Promise<ActiveSession | null> {
  const loaded = await loadSessionMembership(requestHeaders)
  if (!loaded || !tenantIsUsable(loaded.user.role, loaded.member?.organization)) return null
  return loaded.session
}

export async function getActiveSessionWithMembership(
  requestHeaders: Headers,
): Promise<{ session: ActiveSession; membership: ActiveMembership } | null> {
  const loaded = await loadSessionMembership(requestHeaders)
  if (!loaded || !tenantIsUsable(loaded.user.role, loaded.member?.organization)) return null
  return {
    session: loaded.session,
    membership: {
      accessTier: loaded.member?.accessTier ?? null,
      vendorId: loaded.member?.organization?.vendor?.id ?? null,
    },
  }
}
