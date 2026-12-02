import { auth } from "@/lib/auth-server"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { tenantIsUsable } from "@/lib/auth/tenant-access"

export type ActiveSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>

export async function getActiveSession(
  requestHeaders: Headers,
): Promise<ActiveSession | null> {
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
        organization: {
          select: {
            facility: { select: { status: true } },
            vendor: { select: { status: true } },
          },
        },
      },
    }),
  ])
  if (!user || user.deactivatedAt) return null
  if (!tenantIsUsable(user.role, member?.organization)) return null
  return session
}
