import { betterAuth } from "better-auth"
import { APIError } from "better-auth/api"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { organization } from "better-auth/plugins"
import { stripe } from "@better-auth/stripe"
import Stripe from "stripe"
import { Resend } from "resend"
import { prisma } from "@/lib/db"
import { can, type Permission } from "@/lib/auth/permissions"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import { clearTenantGrants } from "@/lib/auth/tenant-grants"
import { deliverAuthEmail } from "@/lib/emails/auth-delivery"
import { ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS } from "@/lib/auth/invitation-expiry"
import { assertUserCreateApproved, isSignUpRequest } from "@/lib/auth/sign-up-gate"

const stripeClient = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null
const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null

const AUTH_FROM = "TYDEi <noreply@tydei.com>"

export function roleLabelFor(role: string): string | undefined {
  const base = role.split(":")[0]?.trim()
  if (!base) return undefined
  return base.charAt(0).toUpperCase() + base.slice(1)
}

const ALLOWED_INVITE_ROLES = new Set(["admin", "member"])
const ALLOWED_UPDATE_ROLES = new Set(["admin", "member"])

function baseRole(role: string): string {
  return role.includes(":") ? (role.split(":")[0] ?? role) : role
}

function assertInviteRoleAllowed(role: string, ctx: string): void {
  const base = baseRole(role)
  if (!ALLOWED_INVITE_ROLES.has(base)) {
    console.warn(`[auth-server.${ctx}] rejected invitation role`, { role })
    throw new APIError("BAD_REQUEST", { message: "Invalid role" })
  }
}

export async function _hookBeforeCreateInvitation(role: string): Promise<void> {
  assertInviteRoleAllowed(role, "beforeCreateInvitation")
}
export async function _hookBeforeAcceptInvitation(role: string | null | undefined): Promise<void> {
  if (role) assertInviteRoleAllowed(role, "beforeAcceptInvitation")
}

export const ALREADY_IN_ORGANIZATION_MESSAGE =
  "You already belong to an organization. Ask a platform administrator to move your account."
export const INVITEE_UNAVAILABLE_MESSAGE =
  "This person can't be invited right now. Ask a platform administrator if they need access."

export type OrgPortal = "facility" | "vendor"

async function organizationPortal(organizationId: string): Promise<OrgPortal | null> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { facility: { select: { id: true } }, vendor: { select: { id: true } } },
  })
  if (org?.facility) return "facility"
  if (org?.vendor) return "vendor"
  return null
}

export async function _hookAssertCanAcceptInvitation(args: {
  userId: string
  organizationId: string
}): Promise<void> {
  const [user, membershipCount, portal] = await Promise.all([
    prisma.user.findUnique({ where: { id: args.userId }, select: { role: true } }),
    prisma.member.count({ where: { userId: args.userId } }),
    organizationPortal(args.organizationId),
  ])
  if (membershipCount > 0) {
    console.warn("[auth-server.beforeAcceptInvitation] user already has a membership", args)
    throw new APIError("BAD_REQUEST", { message: ALREADY_IN_ORGANIZATION_MESSAGE })
  }
  if (user?.role === "admin") {
    console.warn("[auth-server.beforeAcceptInvitation] platform admin cannot join an organization", args)
    throw new APIError("BAD_REQUEST", {
      message: "Platform administrator accounts can't join an organization. Use a separate account.",
    })
  }
  if (!portal) {
    console.warn("[auth-server.beforeAcceptInvitation] organization has no facility or vendor", args)
    throw new APIError("BAD_REQUEST", {
      message: "This organization isn't set up yet. Ask a platform administrator to finish setting it up.",
    })
  }
  await prisma.$transaction(async (tx) => {
    await clearTenantGrants(tx, args.userId)
  })
}

export async function _hookAssertInviteeAvailable(args: {
  email: string
  organizationId: string
}): Promise<void> {
  const invitee = await prisma.user.findFirst({
    where: { email: insensitiveEquals(args.email.trim()) },
    select: {
      id: true,
      role: true,
      members: { select: { organizationId: true }, take: 1 },
    },
  })
  if (!invitee) return
  const reason =
    invitee.members.length > 0
      ? "invitee already has a membership"
      : invitee.role === "admin"
        ? "invitee is a platform admin"
        : null
  if (!reason) return
  console.warn(`[auth-server.beforeCreateInvitation] ${reason}`, {
    inviteeId: invitee.id,
    organizationId: args.organizationId,
  })
  throw new APIError("BAD_REQUEST", { message: INVITEE_UNAVAILABLE_MESSAGE })
}

export async function _hookRoleForNewUser(email: string): Promise<OrgPortal | null> {
  const invitations = await prisma.invitation.findMany({
    where: {
      email: insensitiveEquals(email.trim()),
      status: "pending",
      expiresAt: { gt: new Date() },
    },
    select: {
      organization: {
        select: { facility: { select: { id: true } }, vendor: { select: { id: true } } },
      },
    },
  })
  const portals = new Set<OrgPortal>()
  for (const inv of invitations) {
    if (inv.organization.facility) portals.add("facility")
    else if (inv.organization.vendor) portals.add("vendor")
  }
  return portals.size === 1 ? [...portals][0] ?? null : null
}

export async function _hookAfterUserCreate(user: { id: string; email: string }): Promise<void> {
  const portal = await _hookRoleForNewUser(user.email)
  if (!portal || portal === "facility") return
  await prisma.user.update({ where: { id: user.id }, data: { role: portal } })
}

export async function _hookBeforeUpdateMemberRole(newRole: string): Promise<void> {
  const base = baseRole(newRole)
  if (!ALLOWED_UPDATE_ROLES.has(base)) {
    console.warn("[auth-server.beforeUpdateMemberRole] rejected role", { newRole })
    throw new APIError("BAD_REQUEST", { message: "Invalid role" })
  }
}
export async function _hookAssertActorCan(args: {
  userId: string
  organizationId: string
  permission: Permission
}): Promise<void> {
  const [user, member] = await Promise.all([
    prisma.user.findUnique({ where: { id: args.userId }, select: { role: true } }),
    prisma.member.findFirst({
      where: { userId: args.userId, organizationId: args.organizationId },
      select: { accessTier: true },
    }),
  ])
  if (user?.role === "admin") return
  if (member && can(args.permission, { tier: member.accessTier, side: "facility" })) return
  console.warn("[auth-server.assertActorCan] denied", args)
  throw new APIError("FORBIDDEN", { message: "You do not have permission to do that" })
}
export async function finalizeAcceptedMembership(args: {
  userId: string
  organizationId: string
  resetAccessTier: boolean
  invitationId?: string | null
}): Promise<void> {
  const portal = await organizationPortal(args.organizationId)
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: args.userId }, select: { role: true } })
    if (portal && user && user.role !== "admin" && user.role !== portal) {
      await tx.user.update({ where: { id: args.userId }, data: { role: portal } })
    }
    if (args.resetAccessTier) {
      const invitation = args.invitationId
        ? await tx.invitation.findFirst({
            where: { id: args.invitationId, organizationId: args.organizationId },
            select: { accessTier: true },
          })
        : null
      await tx.member.updateMany({
        where: { userId: args.userId, organizationId: args.organizationId },
        data: { accessTier: invitation?.accessTier ?? "user" },
      })
    }
  })
}

export async function undoAcceptedMembership(args: {
  userId: string
  organizationId: string
  invitationId: string
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.member.deleteMany({
      where: { userId: args.userId, organizationId: args.organizationId },
    })
    await tx.invitation.updateMany({
      where: { id: args.invitationId, organizationId: args.organizationId, status: "accepted" },
      data: { status: "pending" },
    })
  })
}

export async function _hookAfterRemoveMember(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const remaining = await tx.member.count({ where: { userId } })
    if (remaining === 0) await clearTenantGrants(tx, userId)
  })
}

export async function _hookAfterAcceptInvitation(args: {
  userId: string
  organizationId: string
  invitationId?: string | null
}): Promise<void> {
  try {
    await finalizeAcceptedMembership({ ...args, resetAccessTier: true })
  } catch (err) {
    console.error("[auth-server.afterAcceptInvitation]", err, args)
  }
}
export async function _hookAfterSessionCreate(userId: string): Promise<void> {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date() },
    })
  } catch (err) {
    console.error("[auth-server.afterSessionCreate]", err, { userId })
  }
}
export async function _hookBeforeRemoveMember(args: {
  memberRole: string
  memberId: string
  organizationId: string
}): Promise<void> {
  const role = baseRole(args.memberRole)
  if (role !== "admin" && role !== "owner") return
  const members = await prisma.member.findMany({
    where: { organizationId: args.organizationId },
    select: { role: true },
  })
  const remaining = members.filter((m) =>
    ["admin", "owner"].includes(baseRole(m.role)),
  ).length
  if (remaining <= 1) {
    console.warn("[auth-server.beforeRemoveMember] last admin protection", {
      organizationId: args.organizationId,
      memberId: args.memberId,
    })
    throw new APIError("BAD_REQUEST", {
      message: "Cannot remove the last admin of this organization",
    })
  }
}

const trustedOrigins: string[] = [
  process.env.BETTER_AUTH_URL,
  process.env.NEXT_PUBLIC_SITE_URL,
  "http://localhost:3000",
  "https://tydei.com",
  "https://www.tydei.com",
  "https://tydei-app-production.up.railway.app",
].filter((o): o is string => typeof o === "string" && o.length > 0)

export const ORG_HTTP_DISABLED_PATHS = [
  "/organization/add-team-member",
  "/organization/cancel-invitation",
  "/organization/check-slug",
  "/organization/create",
  "/organization/create-role",
  "/organization/create-team",
  "/organization/delete",
  "/organization/delete-role",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/get-full-organization",
  "/organization/get-organization",
  "/organization/get-role",
  "/organization/has-permission",
  "/organization/invite-member",
  "/organization/leave",
  "/organization/list",
  "/organization/list-invitations",
  "/organization/list-members",
  "/organization/list-roles",
  "/organization/list-team-members",
  "/organization/list-teams",
  "/organization/list-user-invitations",
  "/organization/list-user-teams",
  "/organization/remove-member",
  "/organization/remove-team",
  "/organization/remove-team-member",
  "/organization/set-active",
  "/organization/set-active-team",
  "/organization/update",
  "/organization/update-member-role",
  "/organization/update-role",
  "/organization/update-team",
]

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_SITE_URL,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  trustedOrigins: Array.from(new Set(trustedOrigins)),
  disabledPaths: ORG_HTTP_DISABLED_PATHS,
  advanced: {
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
    ipAddress: {
      ipAddressHeaders: ["x-real-ip"],
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5,
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/sign-up/email": { window: 60, max: 5 },
      "/request-password-reset": { window: 60, max: 5 },
      "/reset-password": { window: 60, max: 10 },
      "/get-session": { window: 60, max: 600 },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await deliverAuthEmail(
        resend,
        "[auth-server.sendResetPassword]",
        async () => {
          const { resetPasswordEmail } = await import("@/lib/emails/render")
          const { subject, html, text } = await resetPasswordEmail({
            url,
            userName: user.name,
          })
          return { from: AUTH_FROM, to: user.email, subject, html, text }
        },
        { userId: user.id },
      )
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          assertUserCreateApproved(user.email)
          return { data: user }
        },
        after: async (user) => {
          try {
            await _hookAfterUserCreate(user)
          } catch (err) {
            console.error("[auth-server.afterUserCreate]", err, { userId: user.id })
          }
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { deactivatedAt: true },
          })
          if (user?.deactivatedAt) {
            throw new APIError("FORBIDDEN", {
              message:
                "This account has been deactivated. Contact your administrator.",
            })
          }
          return { data: session }
        },
        after: async (session) => {
          await _hookAfterSessionCreate(session.userId)
        },
      },
    },
  },
  user: {
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await deliverAuthEmail(
          resend,
          "[auth-server.sendChangeEmailConfirmation]",
          async () => {
            const { changeEmailConfirmationEmail } = await import("@/lib/emails/render")
            const { subject, html, text } = await changeEmailConfirmationEmail({
              url,
              newEmail,
              userName: user.name,
            })
            return { from: AUTH_FROM, to: user.email, subject, html, text }
          },
          { userId: user.id },
        )
      },
    },
  },
  emailVerification: {
    sendOnSignIn: true,
    sendVerificationEmail: async ({ user, url }, request) => {
      const delivery = deliverAuthEmail(
        resend,
        "[auth-server.sendVerificationEmail]",
        async () => {
          const { verifyEmailEmail } = await import("@/lib/emails/render")
          const { subject, html, text } = await verifyEmailEmail({
            url,
            userName: user.name,
          })
          return { from: AUTH_FROM, to: user.email, subject, html, text }
        },
        { userId: user.id },
      )
      if (isSignUpRequest(request)) return
      await delivery
    },
  },
  plugins: [
    organization({
      allowUserToCreateOrganization: false,
      invitationExpiresIn: ORGANIZATION_INVITATION_EXPIRES_IN_SECONDS,
      disableOrganizationDeletion: true,
      schema: {
        member: {
          additionalFields: {
            accessTier: {
              type: "string",
              required: false,
              input: false,
              defaultValue: "user",
            },
          },
        },
      },
      sendInvitationEmail: async (data) => {
        await deliverAuthEmail(
          resend,
          "[auth-server.sendInvitationEmail]",
          async () => {
            const { teamInviteEmail } = await import("@/lib/emails/render")
            const { appUrl } = await import("@/lib/site-url")
            const { subject, html, text } = await teamInviteEmail({
              inviterName:
                data.inviter.user.name || data.inviter.user.email || "A teammate",
              orgName: data.organization.name,
              inviteUrl: `${appUrl}/accept-invitation?id=${data.id}`,
              roleLabel: roleLabelFor(data.role),
            })
            return { from: AUTH_FROM, to: data.email, subject, html, text }
          },
          {
            invitationId: data.id,
            email: data.email,
            organizationId: data.organization.id,
          },
        )
      },
      organizationHooks: {
        beforeCreateInvitation: async ({ invitation, inviter, organization: org }) => {
          await _hookAssertActorCan({ userId: inviter.id, organizationId: org.id, permission: "members.manage" })
          await _hookBeforeCreateInvitation(invitation.role)
          await _hookAssertInviteeAvailable({ email: invitation.email, organizationId: org.id })
        },
        beforeCancelInvitation: async ({ cancelledBy, organization: org }) => {
          await _hookAssertActorCan({ userId: cancelledBy.id, organizationId: org.id, permission: "members.manage" })
        },
        afterAcceptInvitation: async ({ invitation, member, user, organization: org }) => {
          await _hookAfterAcceptInvitation({
            userId: member.userId ?? user.id,
            organizationId: org.id,
            invitationId: invitation.id,
          })
        },
        beforeUpdateOrganization: async ({ user, member }) => {
          await _hookAssertActorCan({ userId: user.id, organizationId: member.organizationId, permission: "settings.manage" })
        },
        beforeAcceptInvitation: async ({ invitation, user, organization: org }) => {
          await _hookBeforeAcceptInvitation(invitation.role)
          await _hookAssertCanAcceptInvitation({ userId: user.id, organizationId: org.id })
        },
        beforeUpdateMemberRole: async ({ newRole }) => {
          await _hookBeforeUpdateMemberRole(newRole)
        },
        beforeRemoveMember: async ({ member, organization: org }) => {
          await _hookBeforeRemoveMember({
            memberRole: member.role,
            memberId: member.id,
            organizationId: org.id,
          })
        },
        afterRemoveMember: async ({ member }) => {
          await _hookAfterRemoveMember(member.userId)
        },
      },
    }),
    ...(stripeClient && process.env.STRIPE_WEBHOOK_SECRET
      ? [
          stripe({
            stripeClient,
            stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
          }),
        ]
      : []),
  ],
})
