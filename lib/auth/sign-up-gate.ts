import { APIError } from "better-auth/api"
import { prisma } from "@/lib/db"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"

export const SIGN_UP_EMAIL_PATH = "/sign-up/email"

export async function hasOpenInvitationForEmail(email: string, now: Date = new Date()): Promise<boolean> {
  const invitation = await prisma.invitation.findFirst({
    where: {
      email: insensitiveEquals(email.trim().toLowerCase()),
      status: "pending",
      expiresAt: { gt: now },
    },
    select: { id: true },
  })
  return invitation !== null
}

export async function assertSignUpInvited(
  email: string,
  context: { path?: string } | null,
): Promise<void> {
  if (context?.path !== SIGN_UP_EMAIL_PATH) return
  if (await hasOpenInvitationForEmail(email)) return
  throw new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" })
}
