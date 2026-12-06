"use server"

import { headers } from "next/headers"
import { APIError } from "better-auth/api"
import { z } from "zod"
import { prisma } from "@/lib/db"
import {
  auth,
  ALREADY_IN_ORGANIZATION_MESSAGE,
  finalizeAcceptedMembership,
  undoAcceptedMembership,
} from "@/lib/auth-server"
import { requireAuth } from "@/lib/actions/auth"
import { isMemberUserUniqueViolation } from "@/lib/db/unique-violation"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import type { SafeResult } from "@/lib/actions/safe-result"

const invitationIdSchema = z.string().trim().min(1).max(200)

const INVALID_INVITATION_MESSAGE =
  "This invitation is no longer valid. Ask whoever invited you to send a new one."

const UNEXPECTED_MESSAGE =
  "Accepting the invitation failed unexpectedly. Try again, or ask whoever invited you to resend it."

async function pendingInvitationOrganizationId(id: string): Promise<string | null> {
  try {
    const invitation = await auth.api.getInvitation({ query: { id }, headers: await headers() })
    return invitation?.organizationId ?? null
  } catch {
    return null
  }
}

export async function acceptOrganizationInvitation(
  invitationId: string,
): Promise<SafeResult<null>> {
  const session = await requireAuth()
  const parsed = invitationIdSchema.safeParse(invitationId)
  if (!parsed.success) return { ok: false, error: INVALID_INVITATION_MESSAGE }
  const id = parsed.data
  const userId = session.user.id
  const ctx = { userId, invitationId: id }

  const existing = await prisma.member.findFirst({
    where: { userId },
    select: { organizationId: true },
  })
  if (existing) {
    const pendingOrgId = await pendingInvitationOrganizationId(id)
    if (pendingOrgId === null) {
      const ownInvitation = await prisma.invitation.findFirst({
        where: {
          id,
          organizationId: existing.organizationId,
          email: insensitiveEquals(session.user.email),
        },
        select: { id: true },
      })
      if (!ownInvitation) return { ok: false, error: INVALID_INVITATION_MESSAGE }
    } else if (pendingOrgId !== existing.organizationId) {
      return { ok: false, error: ALREADY_IN_ORGANIZATION_MESSAGE }
    }
    try {
      await finalizeAcceptedMembership({
        userId,
        organizationId: existing.organizationId,
        resetAccessTier: false,
      })
      return { ok: true, data: null }
    } catch (err) {
      console.error("[acceptOrganizationInvitation] finishing an accepted invitation failed", err, ctx)
      return { ok: false, error: UNEXPECTED_MESSAGE }
    }
  }

  let organizationId: string
  try {
    const accepted = await auth.api.acceptInvitation({
      body: { invitationId: id },
      headers: await headers(),
    })
    if (!accepted?.member) {
      console.error("[acceptOrganizationInvitation] accept returned no membership", ctx)
      return { ok: false, error: UNEXPECTED_MESSAGE }
    }
    organizationId = accepted.member.organizationId
  } catch (err) {
    if (isMemberUserUniqueViolation(err)) {
      console.warn("[acceptOrganizationInvitation] concurrent accept hit member unique", ctx)
      return { ok: false, error: ALREADY_IN_ORGANIZATION_MESSAGE }
    }
    if (err instanceof APIError && err.message) return { ok: false, error: err.message }
    console.error("[acceptOrganizationInvitation]", err, ctx)
    return { ok: false, error: UNEXPECTED_MESSAGE }
  }

  try {
    await finalizeAcceptedMembership({
      userId,
      organizationId,
      resetAccessTier: true,
      invitationId: id,
    })
    return { ok: true, data: null }
  } catch (err) {
    console.error("[acceptOrganizationInvitation] finalizing the membership failed", err, ctx)
    try {
      await undoAcceptedMembership({ userId, organizationId, invitationId: id })
    } catch (rollbackErr) {
      console.error("[acceptOrganizationInvitation] removing the half-applied membership failed", rollbackErr, ctx)
    }
    return { ok: false, error: UNEXPECTED_MESSAGE }
  }
}
