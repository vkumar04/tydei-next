"use server"

import { headers } from "next/headers"
import { APIError } from "better-auth/api"
import { z } from "zod"
import { auth, ALREADY_IN_ORGANIZATION_MESSAGE } from "@/lib/auth-server"
import { requireAuth } from "@/lib/actions/auth"
import { isMemberUserUniqueViolation } from "@/lib/db/unique-violation"
import type { SafeResult } from "@/lib/actions/safe-result"

const invitationIdSchema = z.string().trim().min(1).max(200)

export async function acceptOrganizationInvitation(
  invitationId: string,
): Promise<SafeResult<null>> {
  const id = invitationIdSchema.parse(invitationId)
  const session = await requireAuth()
  try {
    await auth.api.acceptInvitation({
      body: { invitationId: id },
      headers: await headers(),
    })
    return { ok: true, data: null }
  } catch (err) {
    if (isMemberUserUniqueViolation(err)) {
      console.warn("[acceptOrganizationInvitation] concurrent accept hit member unique", {
        userId: session.user.id,
        invitationId: id,
      })
      return { ok: false, error: ALREADY_IN_ORGANIZATION_MESSAGE }
    }
    if (err instanceof APIError && err.message) return { ok: false, error: err.message }
    console.error("[acceptOrganizationInvitation]", err, {
      userId: session.user.id,
      invitationId: id,
    })
    return {
      ok: false,
      error: "Accepting the invitation failed unexpectedly. Try again, or ask whoever invited you to resend it.",
    }
  }
}
