"use server"

import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { auth } from "@/lib/auth-server"
import type { UserRole } from "@/lib/generated/prisma/client"
import type { AdminCreateUserInput, AdminUpdateUserInput } from "@/lib/validators/admin"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { normalizeEmail } from "@/lib/validators/email"
import { randomUUID } from "node:crypto"

interface AuthInternalContext {
  password: { hash: (password: string) => Promise<string> }
  internalAdapter: {
    createUser: (data: {
      email: string
      name: string
      emailVerified: boolean
    }) => Promise<{ id: string }>
    createAccount: (data: {
      userId: string
      providerId: string
      accountId: string
      password: string
    }) => Promise<unknown>
    createVerificationValue: (data: {
      value: string
      identifier: string
      expiresAt: Date
    }) => Promise<unknown>
  }
}

function authContext(): Promise<AuthInternalContext> {
  return (auth as unknown as { $context: Promise<AuthInternalContext> }).$context
}

export interface AdminUserRow {
  id: string
  name: string
  email: string
  image: string | null
  role: UserRole
  userType: "facility" | "vendor" | "operator"
  organizationName: string | null
  createdAt: string
  lastLoginAt: string | null
  deactivatedAt: string | null
}

export async function adminGetUsers(input: {
  search?: string
  role?: UserRole
  page?: number
  pageSize?: number
}): Promise<{ users: AdminUserRow[]; total: number }> {
  await requireAdmin()
  const { search, role, page = 1, pageSize = 20 } = input

  const where: Record<string, unknown> = {}
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
    ]
  }
  if (role) where.role = role

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        members: {
          include: { organization: { select: { name: true } } },
          take: 1,
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.user.count({ where }),
  ])

  return serialize({
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
      role: u.role,
      userType:
        u.role === "facility"
          ? ("facility" as const)
          : u.role === "vendor"
            ? ("vendor" as const)
            : ("operator" as const),
      organizationName: u.members[0]?.organization?.name ?? null,
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      deactivatedAt: u.deactivatedAt ? u.deactivatedAt.toISOString() : null,
    })),
    total,
  })
}

async function resolveAccessGrants(input: AdminCreateUserInput): Promise<{
  organizationIds: string[]
  orgNames: string[]
  facilityIds: string[]
}> {
  if (input.role === "admin") {
    return { organizationIds: [], orgNames: [], facilityIds: [] }
  }

  if (input.role === "vendor") {
    if (input.vendorIds.length === 0) {
      return { organizationIds: [], orgNames: [], facilityIds: [] }
    }
    const vendors = await prisma.vendor.findMany({
      where: { id: { in: input.vendorIds } },
      select: { id: true, name: true, organizationId: true },
    })
    assertAllResolved(input.vendorIds, vendors, "vendor")
    const unlinked = vendors.filter((v) => !v.organizationId)
    if (unlinked.length > 0) {
      throw new Error(
        `${unlinked.map((v) => v.name).join(", ")} has no organization yet, so ` +
          `access can't be granted. Set that up first.`,
      )
    }
    return {
      organizationIds: vendors.map((v) => v.organizationId as string),
      orgNames: vendors.map((v) => v.name),
      facilityIds: [],
    }
  }

  if (input.facilityIds.length === 0) {
    return { organizationIds: [], orgNames: [], facilityIds: [] }
  }
  const facilities = await prisma.facility.findMany({
    where: { id: { in: input.facilityIds } },
    select: { id: true, name: true, organizationId: true },
  })
  assertAllResolved(input.facilityIds, facilities, "facility")
  const unlinked = facilities.filter((f) => !f.organizationId)
  if (unlinked.length > 0) {
    throw new Error(
      `${unlinked.map((f) => f.name).join(", ")} has no organization yet, so ` +
        `access can't be granted. Set that up first.`,
    )
  }
  return {
    organizationIds: [
      ...new Set(facilities.map((f) => f.organizationId as string)),
    ],
    orgNames: facilities.map((f) => f.name),
    facilityIds: facilities.map((f) => f.id),
  }
}

function assertAllResolved(
  requested: string[],
  found: { id: string }[],
  label: string,
): void {
  if (found.length === requested.length) return
  const missing = requested.filter((id) => !found.some((f) => f.id === id))
  throw new Error(`Unknown ${label}: ${missing.join(", ")}`)
}

async function sendAccountInvite(args: {
  userId: string
  email: string
  userName: string
  invitedByName?: string | null
  role: UserRole
  orgNames: string[]
}): Promise<void> {
  const ctx = await authContext()
  const token = randomUUID()

  await ctx.internalAdapter.createVerificationValue({
    value: args.userId,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
  })

  const { accountInviteEmail } = await import("@/lib/emails/render")
  const { appUrl } = await import("@/lib/site-url")
  const { subject, html, text } = await accountInviteEmail({
    url: `${appUrl}/reset-password?token=${token}&invite=1`,
    userName: args.userName,
    invitedByName: args.invitedByName,
    roleLabel: ROLE_LABELS[args.role],
    organizations: args.orgNames,
  })

  const { sendEmail } = await import("@/lib/email")
  await sendEmail({ to: args.email, subject, html, text })
}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const ROLE_LABELS: Record<UserRole, string> = {
  facility: "Facility",
  vendor: "Vendor",
  admin: "Platform admin",
}

export async function adminCreateUser(input: AdminCreateUserInput) {
  const session = await requireAdmin()

  const email = normalizeEmail(input.email)

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  })
  if (existing) throw new Error("A user with that email already exists.")

  const { organizationIds, orgNames, facilityIds } = await resolveAccessGrants(
    input,
  )

  const ctx = await authContext()

  const created = await ctx.internalAdapter.createUser({
    email,
    name: input.name,
    emailVerified: true,
  })

  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id: created.id },
      data: { role: input.role },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    })

    if (organizationIds.length > 0) {
      await tx.member.createMany({
        data: organizationIds.map((organizationId) => ({
          organizationId,
          userId: u.id,
          role: "member",
          accessTier: input.accessTier ?? "user",
        })),
        skipDuplicates: true,
      })
    }

    if (facilityIds.length > 0) {
      await tx.facilityAssignment.createMany({
        data: facilityIds.map((facilityId) => ({ userId: u.id, facilityId })),
        skipDuplicates: true,
      })
    }

    return u
  })

  await logAudit({
    userId: session.user.id,
    action: "user.created",
    entityType: "user",
    entityId: user.id,
    metadata: {
      email: user.email,
      role: user.role,
      organizations: orgNames,
      facilityIds,
    },
  })

  try {
    await sendAccountInvite({
      userId: user.id,
      email,
      userName: user.name,
      invitedByName: session.user.name,
      role: user.role,
      orgNames,
    })
  } catch (err) {
    console.error("[adminCreateUser] invite email failed", err, {
      email,
      userId: user.id,
    })
  }

  return serialize(user)
}

export async function adminUpdateUser(id: string, input: AdminUpdateUserInput) {
  const session = await requireAdmin()

  const before = await prisma.user.findUnique({
    where: { id },
    select: { email: true, name: true, role: true },
  })
  if (!before) throw new Error("User not found.")

  const nextEmail = input.email ? normalizeEmail(input.email) : undefined
  const data = nextEmail ? { ...input, email: nextEmail } : input

  const losingAdmin = before.role === "admin" && input.role && input.role !== "admin"
  if (losingAdmin) {
    assertNotSelf([id], session.user.id, "demote")
    await assertLeavesAnAdminStanding([id])
  }

  const emailChanged = !!nextEmail && nextEmail !== before.email

  const user = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, name: true, email: true, role: true, createdAt: true },
  })

  const revoked =
    losingAdmin || emailChanged || input.role !== undefined
      ? await revokeAllSessions([id])
      : 0

  await logAudit({
    userId: session.user.id,
    action: emailChanged ? "user.email_changed" : "user.updated",
    entityType: "user",
    entityId: id,
    metadata: {
      updatedFields: Object.keys(input),
      ...(emailChanged ? { previousEmail: before.email, newEmail: nextEmail } : {}),
      ...(losingAdmin ? { demotedFrom: "admin", newRole: input.role } : {}),
      sessionsRevoked: revoked,
    },
  })

  if (emailChanged && before.email) {
    try {
      const { adminEmailChangedEmail } = await import("@/lib/emails/render")
      const { sendEmail } = await import("@/lib/email")
      const { subject, html, text } = await adminEmailChangedEmail({
        userName: before.name,
        previousEmail: before.email,
        newEmail: nextEmail as string,
        changedByName: session.user.name,
      })
      await sendEmail({ to: before.email, subject, html, text })
    } catch (err) {
      console.error("[adminUpdateUser] email-change notice failed", err, {
        userId: id,
      })
    }
  }

  return serialize(user)
}

async function assertLeavesAnAdminStanding(
  losingAdminIds: string[],
): Promise<void> {
  if (losingAdminIds.length === 0) return

  const targets = await prisma.user.findMany({
    where: { id: { in: losingAdminIds }, role: "admin", deactivatedAt: null },
    select: { id: true },
  })
  if (targets.length === 0) return

  const activeAdmins = await prisma.user.count({
    where: { role: "admin", deactivatedAt: null },
  })
  if (activeAdmins - targets.length < 1) {
    throw new Error(
      "This would remove the last active platform admin and lock everyone " +
        "out of the admin console. Create or reactivate another admin first.",
    )
  }
}

function assertNotSelf(ids: string[], callerId: string, verb: string): void {
  if (ids.includes(callerId)) {
    throw new Error(`You cannot ${verb} your own account.`)
  }
}

async function describeDeleteBlockers(ids: string[]): Promise<string[]> {
  const [auditRows, renewalNotes, insightFlags] = await Promise.all([
    prisma.auditLog.groupBy({
      by: ["userId"],
      where: { userId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.renewalNote.count({ where: { authorId: { in: ids } } }),
    prisma.rebateInsightFlag.count({ where: { flaggedBy: { in: ids } } }),
  ])
  const audits = auditRows.reduce((sum, r) => sum + r._count._all, 0)

  const blockers: string[] = []
  if (audits) blockers.push(`${audits} audit-log entr${audits === 1 ? "y" : "ies"}`)
  if (renewalNotes) blockers.push(`${renewalNotes} renewal note(s)`)
  if (insightFlags) blockers.push(`${insightFlags} rebate insight flag(s)`)
  return blockers
}

async function revokeAllSessions(userIds: string[]): Promise<number> {
  if (userIds.length === 0) return 0
  const { count } = await prisma.session.deleteMany({
    where: { userId: { in: userIds } },
  })
  return count
}

export async function adminDeleteUser(id: string) {
  const session = await requireAdmin()
  assertNotSelf([id], session.user.id, "delete")
  await assertLeavesAnAdminStanding([id])

  const blockers = await describeDeleteBlockers([id])
  if (blockers.length > 0) {
    throw new Error(
      `This user has ${blockers.join(", ")} and can't be deleted — that ` +
        `history has to stay attached to whoever performed it. Deactivate ` +
        `them instead: they lose access immediately and the record is kept.`,
    )
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: { email: true, role: true },
  })

  await revokeAllSessions([id])
  await prisma.user.delete({ where: { id } })

  await logAudit({
    userId: session.user.id,
    action: "user.deleted",
    entityType: "user",
    entityId: id,
    metadata: { email: target?.email, role: target?.role },
  })
}

export async function adminBulkDeleteUsers(ids: string[]) {
  const session = await requireAdmin()
  assertNotSelf(ids, session.user.id, "delete")
  await assertLeavesAnAdminStanding(ids)

  const blockers = await describeDeleteBlockers(ids)
  if (blockers.length > 0) {
    throw new Error(
      `Some of these users have ${blockers.join(", ")} and can't be deleted. ` +
        `Deactivate them instead to keep the record intact.`,
    )
  }

  await revokeAllSessions(ids)
  const result = await prisma.user.deleteMany({ where: { id: { in: ids } } })

  await logAudit({
    userId: session.user.id,
    action: "user.bulk_deleted",
    entityType: "user",
    entityId: ids.join(","),
    metadata: { count: result.count, ids },
  })

  return { deleted: result.count }
}

export async function adminSetUserActive(id: string, active: boolean) {
  const session = await requireAdmin()

  if (!active) {
    assertNotSelf([id], session.user.id, "deactivate")
    await assertLeavesAnAdminStanding([id])
  }

  const user = await prisma.user.update({
    where: { id },
    data: { deactivatedAt: active ? null : new Date() },
    select: { id: true, name: true, email: true, role: true, createdAt: true, deactivatedAt: true },
  })

  const revoked = active ? 0 : await revokeAllSessions([id])

  await logAudit({
    userId: session.user.id,
    action: active ? "user.reactivated" : "user.deactivated",
    entityType: "user",
    entityId: id,
    metadata: { email: user.email, role: user.role, sessionsRevoked: revoked },
  })

  return serialize(user)
}
