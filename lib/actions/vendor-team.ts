"use server"

import { headers } from "next/headers"
import { unstable_rethrow } from "next/navigation"
import { z } from "zod"
import { APIError } from "better-auth/api"
import { prisma } from "@/lib/db"
import { auth } from "@/lib/auth-server"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { rateLimit } from "@/lib/rate-limit"
import { trackEmailDelivery } from "@/lib/emails/auth-delivery"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import {
  actionOk,
  failAction,
  UserFacingError,
  type ActionResult,
} from "@/lib/action-result"
import type { AccessTier } from "@/lib/auth/permissions"
import { VENDOR_INVITE_ROLES } from "@/lib/validators/vendor-team"

const INVITE_LIMIT_PER_HOUR = 20

export interface VendorTeamMemberRow {
  id: string
  userId: string
  name: string
  email: string
  role: string
  accessTier: AccessTier
  joinedAt: string
}

export interface VendorPendingInvitation {
  id: string
  email: string
  role: string
  expiresAt: string
  expired: boolean
  invitedAt: string
}

export interface VendorTeam {
  members: VendorTeamMemberRow[]
  invitations: VendorPendingInvitation[]
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  role: z.enum(VENDOR_INVITE_ROLES).default("member"),
})

const invitationIdSchema = z.string().trim().min(1).max(200)

function baseRole(role: string): string {
  return role.includes(":") ? (role.split(":")[0] ?? role) : role
}

async function callerVendorOrganization(): Promise<{
  userId: string
  vendorId: string
  organizationId: string
}> {
  const session = await requireVendor()
  if (!session.vendor.organizationId) {
    throw new UserFacingError("Your vendor has no organization yet. Ask an administrator to set it up.")
  }
  return {
    userId: session.user.id,
    vendorId: session.vendor.id,
    organizationId: session.vendor.organizationId,
  }
}

function apiErrorMessage(err: unknown): unknown {
  if (err instanceof APIError && err.message) return new UserFacingError(err.message)
  return err
}

export async function getVendorTeam(): Promise<VendorTeam> {
  await requireCan("settings.view")
  const { organizationId } = await callerVendorOrganization()
  const now = new Date()

  const [members, invitations] = await Promise.all([
    prisma.member.findMany({
      where: { organizationId },
      select: {
        id: true,
        role: true,
        accessTier: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.invitation.findMany({
      where: { organizationId, status: "pending" },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ])

  return serialize({
    members: members.map((m) => ({
      id: m.id,
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      role: baseRole(m.role),
      accessTier: m.accessTier,
      joinedAt: m.createdAt.toISOString(),
    })),
    invitations: invitations.map((i) => ({
      id: i.id,
      email: i.email,
      role: baseRole(i.role ?? "member"),
      expiresAt: i.expiresAt.toISOString(),
      expired: i.expiresAt.getTime() <= now.getTime(),
      invitedAt: i.createdAt.toISOString(),
    })),
  })
}

export async function inviteVendorMember(input: {
  email: string
  role?: string
}): Promise<ActionResult<{ email: string }>> {
  let organizationId: string | undefined
  try {
    await requireCan("members.manage")
    const caller = await callerVendorOrganization()
    organizationId = caller.organizationId
    const parsed = inviteSchema.parse(input)
    const { success } = rateLimit(
      `invite:${caller.organizationId}`,
      INVITE_LIMIT_PER_HOUR,
      60 * 60_000,
    )
    if (!success) {
      throw new UserFacingError(
        "Too many invitations sent in the last hour. Please try again later.",
      )
    }
    const requestHeaders = await headers()
    let emailFailed = false
    try {
      emailFailed = (
        await trackEmailDelivery(() =>
          auth.api.createInvitation({
            body: {
              email: parsed.email,
              role: parsed.role,
              organizationId: caller.organizationId,
            },
            headers: requestHeaders,
          }),
        )
      ).emailFailed
    } catch (err) {
      throw apiErrorMessage(err)
    }
    await logAudit({
      userId: caller.userId,
      action: "vendor.member_invited",
      entityType: "vendor",
      entityId: caller.vendorId,
      metadata: { role: parsed.role, emailFailed },
    })
    if (emailFailed) return invitationEmailNotSent()
    return actionOk({ email: parsed.email })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[inviteVendorMember]", err, "Could not send the invitation.", {
      organizationId,
    })
  }
}

async function ownPendingInvitation(invitationId: string, organizationId: string) {
  const id = invitationIdSchema.parse(invitationId)
  const invitation = await prisma.invitation.findFirst({
    where: { id, organizationId, status: "pending" },
    select: { id: true, email: true, role: true },
  })
  if (!invitation) {
    throw new UserFacingError("That invitation was not found. It may have been accepted or canceled.")
  }
  return invitation
}

export async function resendVendorInvitation(
  invitationId: string,
): Promise<ActionResult<{ email: string }>> {
  let organizationId: string | undefined
  try {
    await requireCan("members.manage")
    const caller = await callerVendorOrganization()
    organizationId = caller.organizationId
    const invitation = await ownPendingInvitation(invitationId, caller.organizationId)
    const { success } = rateLimit(
      `invite:${caller.organizationId}`,
      INVITE_LIMIT_PER_HOUR,
      60 * 60_000,
    )
    if (!success) {
      throw new UserFacingError(
        "Too many invitations sent in the last hour. Please try again later.",
      )
    }
    const role = baseRole(invitation.role ?? "member") === "admin" ? "admin" : "member"
    const requestHeaders = await headers()
    let emailFailed = false
    try {
      emailFailed = (
        await trackEmailDelivery(() =>
          auth.api.createInvitation({
            body: {
              email: invitation.email,
              role,
              organizationId: caller.organizationId,
              resend: true,
            },
            headers: requestHeaders,
          }),
        )
      ).emailFailed
    } catch (err) {
      throw apiErrorMessage(err)
    }
    await logAudit({
      userId: caller.userId,
      action: "vendor.member_invitation_resent",
      entityType: "vendor",
      entityId: caller.vendorId,
      metadata: { invitationId: invitation.id, emailFailed },
    })
    if (emailFailed) return invitationEmailNotSent()
    return actionOk({ email: invitation.email })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[resendVendorInvitation]", err, "Could not resend the invitation.", {
      organizationId,
      invitationId,
    })
  }
}

export async function cancelVendorInvitation(
  invitationId: string,
): Promise<ActionResult<{ email: string }>> {
  let organizationId: string | undefined
  try {
    await requireCan("members.manage")
    const caller = await callerVendorOrganization()
    organizationId = caller.organizationId
    const invitation = await ownPendingInvitation(invitationId, caller.organizationId)
    try {
      await auth.api.cancelInvitation({
        body: { invitationId: invitation.id },
        headers: await headers(),
      })
    } catch (err) {
      throw apiErrorMessage(err)
    }
    await logAudit({
      userId: caller.userId,
      action: "vendor.member_invitation_canceled",
      entityType: "vendor",
      entityId: caller.vendorId,
      metadata: { invitationId: invitation.id },
    })
    return actionOk({ email: invitation.email })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[cancelVendorInvitation]", err, "Could not cancel the invitation.", {
      organizationId,
      invitationId,
    })
  }
}

function invitationEmailNotSent(): ActionResult<{ email: string }> {
  return {
    ok: false,
    code: "EMAIL_NOT_SENT",
    error:
      "The invitation was saved, but the email could not be sent. Resend it from the pending invitations list.",
  }
}
