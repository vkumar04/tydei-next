import { betterAuth } from "better-auth"
import { APIError } from "better-auth/api"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { organization } from "better-auth/plugins"
import { stripe } from "@better-auth/stripe"
import Stripe from "stripe"
import { Resend } from "resend"
import { prisma } from "@/lib/db"
import { can, type Permission } from "@/lib/auth/permissions"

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
export async function _hookAfterAcceptInvitation(memberId: string): Promise<void> {
  await prisma.member.update({
    where: { id: memberId },
    data: { accessTier: "user" },
  })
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
      "/forget-password": { window: 60, max: 5 },
      "/reset-password": { window: 60, max: 10 },
    },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      if (!resend) {
        console.error(
          "[auth-server.sendResetPassword] RESEND_API_KEY missing — no reset email sent",
          { userId: user.id },
        )
        throw new Error("Email delivery is not configured. Contact support.")
      }
      const { resetPasswordEmail } = await import("@/lib/emails/render")
      const { subject, html, text } = await resetPasswordEmail({
        url,
        userName: user.name,
      })
      await resend.emails.send({
        from: AUTH_FROM,
        to: user.email,
        subject,
        html,
        text,
      })
    },
  },
  databaseHooks: {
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
        if (!resend) {
          console.error(
            "[auth-server.sendChangeEmailConfirmation] RESEND_API_KEY missing — email change cannot be confirmed",
            { userId: user.id },
          )
          return
        }
        try {
          const { changeEmailConfirmationEmail } = await import("@/lib/emails/render")
          const { subject, html, text } = await changeEmailConfirmationEmail({
            url,
            newEmail,
            userName: user.name,
          })
          await resend.emails.send({
            from: AUTH_FROM,
            to: user.email,
            subject,
            html,
            text,
          })
        } catch (err) {
          console.error("[auth-server.sendChangeEmailConfirmation]", err, {
            userId: user.id,
          })
        }
      },
    },
  },
  emailVerification: {
    sendOnSignIn: true,
    sendVerificationEmail: async ({ user, url }) => {
      if (!resend) {
        console.error(
          "[auth-server.sendVerificationEmail] RESEND_API_KEY missing — no verification email sent",
          { userId: user.id },
        )
        throw new Error("Email delivery is not configured. Contact support.")
      }
      const { verifyEmailEmail } = await import("@/lib/emails/render")
      const { subject, html, text } = await verifyEmailEmail({
        url,
        userName: user.name,
      })
      await resend.emails.send({
        from: AUTH_FROM,
        to: user.email,
        subject,
        html,
        text,
      })
    },
  },
  plugins: [
    organization({
      allowUserToCreateOrganization: false,
      disableOrganizationDeletion: true,
      sendInvitationEmail: async (data) => {
        if (!resend) {
          console.error(
            "[auth-server.sendInvitationEmail] RESEND_API_KEY missing — invitation created but no email sent",
            { invitationId: data.id, email: data.email },
          )
          return
        }
        try {
          const { teamInviteEmail } = await import("@/lib/emails/render")
          const { appUrl } = await import("@/lib/site-url")
          const { subject, html, text } = await teamInviteEmail({
            inviterName:
              data.inviter.user.name || data.inviter.user.email || "A teammate",
            orgName: data.organization.name,
            inviteUrl: `${appUrl}/accept-invitation?id=${data.id}`,
            roleLabel: roleLabelFor(data.role),
          })
          await resend.emails.send({
            from: AUTH_FROM,
            to: data.email,
            subject,
            html,
            text,
          })
        } catch (err) {
          console.error("[auth-server.sendInvitationEmail]", err, {
            invitationId: data.id,
            email: data.email,
            organizationId: data.organization.id,
          })
        }
      },
      organizationHooks: {
        beforeCreateInvitation: async ({ invitation, inviter, organization: org }) => {
          await _hookAssertActorCan({ userId: inviter.id, organizationId: org.id, permission: "members.manage" })
          await _hookBeforeCreateInvitation(invitation.role)
        },
        beforeCancelInvitation: async ({ cancelledBy, organization: org }) => {
          await _hookAssertActorCan({ userId: cancelledBy.id, organizationId: org.id, permission: "members.manage" })
        },
        afterAcceptInvitation: async ({ member }) => {
          await _hookAfterAcceptInvitation(member.id)
        },
        beforeUpdateOrganization: async ({ user, member }) => {
          await _hookAssertActorCan({ userId: user.id, organizationId: member.organizationId, permission: "settings.manage" })
        },
        beforeAcceptInvitation: async ({ invitation }) => {
          await _hookBeforeAcceptInvitation(invitation.role)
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
