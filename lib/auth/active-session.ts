import { auth } from "@/lib/auth-server"
import { prisma } from "@/lib/db"

export type ActiveSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>

export async function getActiveSession(
  requestHeaders: Headers,
): Promise<ActiveSession | null> {
  const session = await auth.api.getSession({ headers: requestHeaders })
  if (!session) return null
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { deactivatedAt: true },
  })
  if (!user || user.deactivatedAt) return null
  return session
}
