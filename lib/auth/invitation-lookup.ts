import "server-only"
import { prisma } from "@/lib/db"

export interface InvitationRecipient {
  email: string
  organizationName: string
}

export async function findOpenInvitationRecipient(
  id: string,
  now: Date = new Date(),
): Promise<InvitationRecipient | null> {
  const invitation = await prisma.invitation.findUnique({
    where: { id },
    select: {
      email: true,
      status: true,
      expiresAt: true,
      organization: { select: { name: true } },
    },
  })
  if (!invitation) return null
  if (invitation.status !== "pending" || invitation.expiresAt < now) return null
  return {
    email: invitation.email,
    organizationName: invitation.organization.name,
  }
}
