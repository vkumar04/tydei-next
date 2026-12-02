"use server"

import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { auth } from "@/lib/auth-server"
import type { Prisma, UserRole } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { PRIMARY_MEMBERSHIP_ORDER } from "@/lib/auth/membership"
import { normalizeEmail } from "@/lib/validators/email"
import {
  adminCreateUserSchema,
  adminSetUserAccessSchema,
  adminSetUserActiveSchema,
  adminUpdateUserSchema,
  adminUserIdSchema,
  adminUserIdsSchema,
  adminUsersQuerySchema,
  type AccessTierValue,
  type AdminCreateUserInput,
  type AdminSetUserAccessInput,
  type AdminUpdateUserInput,
  type AdminUsersQueryInput,
  type OrgRoleValue,
} from "@/lib/validators/admin-users"
import { insensitiveContains, insensitiveEquals } from "@/lib/db/insensitive-equals"
import { isMemberUserUniqueViolation } from "@/lib/db/unique-violation"

interface AuthInternalContext {
  internalAdapter: {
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

type Tx = Prisma.TransactionClient
type TenantKind = "facility" | "vendor"

interface TenantTarget {
  kind: TenantKind
  id: string
  name: string
  organizationId: string
}

interface MembershipGrant {
  organizationName: string
  accessTier: AccessTierValue
  orgRole: string
  firstMember: boolean
}

export interface AdminUserRow {
  id: string
  name: string
  email: string
  image: string | null
  role: UserRole
  userType: "facility" | "vendor" | "operator"
  organizationName: string | null
  facilityId: string | null
  vendorId: string | null
  accessTier: AccessTierValue | null
  orgRole: string | null
  createdAt: string
  lastLoginAt: string | null
  deactivatedAt: string | null
}

export interface AdminUserStats {
  total: number
  active: number
  facility: number
  vendor: number
  admin: number
}

export interface AdminUsersTenantFilter {
  kind: TenantKind
  id: string
  name: string
}

export interface AdminUsersPage {
  tenantFilter: AdminUsersTenantFilter | null
  users: AdminUserRow[]
  total: number
  catalogTotal: number
  page: number
  pageSize: number
  pageCount: number
  search: string
  stats: AdminUserStats
}

export interface AdminDeleteResult {
  deleted: number
}

export interface AdminUserAccess {
  accessTier: AccessTierValue
  orgRole: string
}

export interface AdminUserActiveState {
  id: string
  deactivatedAt: string | null
}

export interface AdminUserSummary {
  id: string
  name: string
  email: string
  role: UserRole
  createdAt: string
  accessTier: AccessTierValue | null
  orgRole: string | null
}

const EMAIL_IN_USE = "A user with that email already exists."
const USER_ALREADY_IN_ORG =
  "This user just joined an organization in another request. Reload and try again."
const ORG_ADMIN_ROLES = new Set(["owner", "admin"])

const USER_SUMMARY_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
} satisfies Prisma.UserSelect

const PRIMARY_MEMBERSHIP_SELECT = {
  id: true,
  role: true,
  accessTier: true,
  organizationId: true,
  organization: {
    select: {
      name: true,
      facility: { select: { id: true } },
      vendor: { select: { id: true } },
    },
  },
} satisfies Prisma.MemberSelect

function isUniqueViolation(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    (err as { code?: unknown }).code === "P2002"
  )
}

function userTypeFor(role: UserRole): AdminUserRow["userType"] {
  if (role === "facility") return "facility"
  if (role === "vendor") return "vendor"
  return "operator"
}

function baseOrgRole(role: string): string {
  return role.split(":")[0]?.trim() ?? role
}

export async function adminGetUsers(
  input: AdminUsersQueryInput = {},
): Promise<SafeResult<AdminUsersPage>> {
  const ctx = { role: input?.role, facilityId: input?.facilityId, vendorId: input?.vendorId }
  return toSafeResult("adminGetUsers", ctx, async () => {
    await requireAdmin()
    const q = adminUsersQuerySchema.parse(input ?? {})

    let tenantFilter: AdminUsersTenantFilter | null = null
    if (q.tenant) {
      const [tenant] =
        q.tenant.kind === "facility"
          ? await prisma.facility.findMany({
              where: { id: { in: [q.tenant.id] } },
              select: { id: true, name: true },
              take: 1,
            })
          : await prisma.vendor.findMany({
              where: { id: { in: [q.tenant.id] } },
              select: { id: true, name: true },
              take: 1,
            })
      if (!tenant) throw new Error(`Unknown ${q.tenant.kind}: ${q.tenant.id}`)
      tenantFilter = { kind: q.tenant.kind, id: tenant.id, name: tenant.name }
    }

    const baseWhere: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(tenantFilter
        ? {
            members: {
              some: {
                organization:
                  tenantFilter.kind === "facility"
                    ? { facility: { is: { id: tenantFilter.id } } }
                    : { vendor: { is: { id: tenantFilter.id } } },
              },
            },
          }
        : {}),
    }
    const where: Prisma.UserWhereInput = q.search
      ? {
          ...baseWhere,
          OR: [
            { name: insensitiveContains(q.search) },
            { email: insensitiveContains(q.search) },
          ],
        }
      : baseWhere

    const [roleGroups, active, catalogTotal, searchTotal] = await Promise.all([
      prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
      prisma.user.count({ where: { deactivatedAt: null } }),
      prisma.user.count({ where: baseWhere }),
      q.search ? prisma.user.count({ where }) : undefined,
    ])

    const countFor = (role: UserRole) =>
      roleGroups.find((g) => g.role === role)?._count._all ?? 0
    const stats: AdminUserStats = {
      total: roleGroups.reduce((sum, g) => sum + g._count._all, 0),
      active,
      facility: countFor("facility"),
      vendor: countFor("vendor"),
      admin: countFor("admin"),
    }

    const total = searchTotal ?? catalogTotal
    const pageCount = Math.max(1, Math.ceil(total / q.pageSize))
    const page = Math.min(q.page, pageCount)

    const users = await prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        createdAt: true,
        lastLoginAt: true,
        deactivatedAt: true,
        members: {
          orderBy: PRIMARY_MEMBERSHIP_ORDER,
          take: 1,
          select: PRIMARY_MEMBERSHIP_SELECT,
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * q.pageSize,
      take: q.pageSize,
    })

    return serialize({
      tenantFilter,
      users: users.map((u): AdminUserRow => {
        const m = u.members[0]
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          image: u.image,
          role: u.role,
          userType: userTypeFor(u.role),
          organizationName: m?.organization?.name ?? null,
          facilityId: m?.organization?.facility?.id ?? null,
          vendorId: m?.organization?.vendor?.id ?? null,
          accessTier: m?.accessTier ?? null,
          orgRole: m?.role ?? null,
          createdAt: u.createdAt.toISOString(),
          lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
          deactivatedAt: u.deactivatedAt ? u.deactivatedAt.toISOString() : null,
        }
      }),
      total,
      catalogTotal,
      page,
      pageSize: q.pageSize,
      pageCount,
      search: q.search,
      stats,
    })
  })
}

async function resolveTenantTarget(
  tx: Tx,
  role: UserRole,
  facilityId: string | null | undefined,
  vendorId: string | null | undefined,
): Promise<TenantTarget | null> {
  if (role === "admin") return null
  const kind: TenantKind = role
  const id = kind === "facility" ? facilityId : vendorId
  if (!id) return null

  const [row] =
    kind === "facility"
      ? await tx.facility.findMany({
          where: { id: { in: [id] } },
          select: { id: true, name: true, organizationId: true },
          take: 1,
        })
      : await tx.vendor.findMany({
          where: { id: { in: [id] } },
          select: { id: true, name: true, organizationId: true },
          take: 1,
        })
  if (!row) throw new Error(`Unknown ${kind}: ${id}`)
  if (!row.organizationId) {
    throw new Error(
      `${row.name} has no organization yet, so access can't be granted. ` +
        `Set that up first.`,
    )
  }
  return { kind, id: row.id, name: row.name, organizationId: row.organizationId }
}

async function clearMemberships(tx: Tx, userId: string): Promise<void> {
  await tx.member.deleteMany({ where: { userId } })
  await tx.facilityAssignment.deleteMany({ where: { userId } })
  await tx.divisionMember.deleteMany({ where: { userId } })
}

async function grantMembership(
  tx: Tx,
  userId: string,
  target: TenantTarget,
  overrides: { accessTier?: AccessTierValue | null; orgRole?: OrgRoleValue | null },
): Promise<MembershipGrant> {
  const existingMembers = await tx.member.count({
    where: { organizationId: target.organizationId },
  })
  const firstMember = existingMembers === 0
  const accessTier = overrides.accessTier ?? (firstMember ? "super" : "user")
  const orgRole = overrides.orgRole ?? (firstMember ? "admin" : "member")

  await tx.member.create({
    data: {
      organizationId: target.organizationId,
      userId,
      role: orgRole,
      accessTier,
    },
  })
  if (target.kind === "facility") {
    await tx.facilityAssignment.createMany({
      data: [{ userId, facilityId: target.id }],
      skipDuplicates: true,
    })
  }
  return { organizationName: target.name, accessTier, orgRole, firstMember }
}

async function lockAndAssertAdminsRemain(
  tx: Tx,
  losingAdminIds: string[],
): Promise<void> {
  const activeAdmins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "user"
    WHERE role = 'admin' AND "deactivatedAt" IS NULL
    FOR UPDATE`
  const losing = activeAdmins.filter((a) => losingAdminIds.includes(a.id)).length
  if (losing === 0) return
  if (activeAdmins.length - losing < 1) {
    throw new Error(
      "This would remove the last active platform admin and lock everyone " +
        "out of the admin console. Create or reactivate another admin first.",
    )
  }
}

async function lockOrgMembers(tx: Tx, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "member" WHERE "organizationId" = ${organizationId} FOR UPDATE`
}

async function assertLeavesAnOrgAdmin(
  tx: Tx,
  organizationId: string,
  memberId: string,
  organizationName: string,
): Promise<void> {
  await lockOrgMembers(tx, organizationId)
  const others = await tx.member.findMany({
    where: { organizationId, NOT: { id: memberId }, user: { deactivatedAt: null } },
    select: { role: true },
  })
  if (!others.some((m) => ORG_ADMIN_ROLES.has(baseOrgRole(m.role)))) {
    throw new Error(
      `This is the last admin of ${organizationName}, so nobody could manage ` +
        `its team. Make another member an admin first.`,
    )
  }
}

async function assertOrgsKeepAnAdmin(
  tx: Tx,
  leavingUserIds: string[],
  keepOrganizationId?: string,
): Promise<void> {
  const leavingMemberships = await tx.member.findMany({
    where: {
      userId: { in: leavingUserIds },
      user: { deactivatedAt: null },
      ...(keepOrganizationId ? { NOT: { organizationId: keepOrganizationId } } : {}),
    },
    select: { role: true, organizationId: true, organization: { select: { name: true } } },
  })
  const orgs = new Map<string, string>()
  for (const m of leavingMemberships) {
    if (ORG_ADMIN_ROLES.has(baseOrgRole(m.role))) {
      orgs.set(m.organizationId, m.organization?.name ?? "this organization")
    }
  }
  for (const [organizationId, organizationName] of [...orgs].sort(([a], [b]) => a.localeCompare(b))) {
    await lockOrgMembers(tx, organizationId)
    const remaining = await tx.member.findMany({
      where: {
        organizationId,
        userId: { notIn: leavingUserIds },
        user: { deactivatedAt: null },
      },
      select: { role: true },
    })
    if (remaining.length === 0) continue
    if (!remaining.some((m) => ORG_ADMIN_ROLES.has(baseOrgRole(m.role)))) {
      throw new Error(
        `This would leave ${organizationName} without an active admin, so nobody ` +
          `could manage its team. Make another member an admin first.`,
      )
    }
  }
}

function assertNotSelf(ids: string[], callerId: string, verb: string): void {
  if (ids.includes(callerId)) {
    throw new Error(`You cannot ${verb} your own account.`)
  }
}

async function describeDeleteBlockers(tx: Tx, ids: string[]): Promise<string[]> {
  const [auditRows, renewalNotes, insightFlags, contracts, payments, credits, renewalTasks] =
    await Promise.all([
      tx.auditLog.groupBy({
        by: ["userId"],
        where: { userId: { in: ids } },
        _count: { _all: true },
      }),
      tx.renewalNote.count({ where: { authorId: { in: ids } } }),
      tx.rebateInsightFlag.count({ where: { flaggedBy: { in: ids } } }),
      tx.contract.count({ where: { createdById: { in: ids } } }),
      tx.payment.count({ where: { createdById: { in: ids } } }),
      tx.credit.count({ where: { createdById: { in: ids } } }),
      tx.renewalTask.count({ where: { completedBy: { in: ids } } }),
    ])
  const audits = auditRows.reduce((sum, r) => sum + r._count._all, 0)

  const blockers: string[] = []
  if (audits) blockers.push(`${audits} audit-log entr${audits === 1 ? "y" : "ies"}`)
  if (renewalNotes) blockers.push(`${renewalNotes} renewal note(s)`)
  if (insightFlags) blockers.push(`${insightFlags} rebate insight flag(s)`)
  if (contracts) blockers.push(`${contracts} contract(s) they created`)
  if (payments) blockers.push(`${payments} payment(s) they recorded`)
  if (credits) blockers.push(`${credits} credit(s) they recorded`)
  if (renewalTasks) blockers.push(`${renewalTasks} renewal task(s) they completed`)
  return blockers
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

export async function adminCreateUser(
  input: AdminCreateUserInput,
): Promise<SafeResult<AdminUserSummary>> {
  return toSafeResult("adminCreateUser", { role: input?.role }, async () => {
    const session = await requireAdmin()
    const data = adminCreateUserSchema.parse(input)

    const existing = await prisma.user.findFirst({
      where: { email: insensitiveEquals(data.email) },
      select: { id: true },
    })
    if (existing) throw new Error(EMAIL_IN_USE)

    let created: {
      user: { id: string; name: string; email: string; role: UserRole; createdAt: Date }
      target: TenantTarget | null
      grant: MembershipGrant | null
    }
    try {
      created = await prisma.$transaction(async (tx) => {
        const target = await resolveTenantTarget(
          tx,
          data.role,
          data.facilityId,
          data.vendorId,
        )
        const user = await tx.user.create({
          data: {
            email: data.email,
            name: data.name,
            emailVerified: true,
            role: data.role,
          },
          select: USER_SUMMARY_SELECT,
        })
        const grant = target
          ? await grantMembership(tx, user.id, target, {
              accessTier: data.accessTier,
              orgRole: data.orgRole,
            })
          : null
        return { user, target, grant }
      })
    } catch (err) {
      if (isMemberUserUniqueViolation(err)) throw new Error(USER_ALREADY_IN_ORG)
      if (isUniqueViolation(err)) throw new Error(EMAIL_IN_USE)
      throw err
    }

    const { user, target, grant } = created
    const orgNames = target ? [target.name] : []

    await logAudit({
      userId: session.user.id,
      action: "user.created",
      entityType: "user",
      entityId: user.id,
      metadata: {
        email: user.email,
        role: user.role,
        organizations: orgNames,
        facilityIds: target?.kind === "facility" ? [target.id] : [],
        vendorIds: target?.kind === "vendor" ? [target.id] : [],
        accessTier: grant?.accessTier ?? null,
        orgRole: grant?.orgRole ?? null,
        firstMember: grant?.firstMember ?? false,
      },
    })

    try {
      await sendAccountInvite({
        userId: user.id,
        email: user.email,
        userName: user.name,
        invitedByName: session.user.name,
        role: user.role,
        orgNames,
      })
    } catch (err) {
      console.error("[adminCreateUser] invite email failed", err, {
        userId: user.id,
      })
    }

    return serialize({
      ...user,
      createdAt: user.createdAt.toISOString(),
      accessTier: grant?.accessTier ?? null,
      orgRole: grant?.orgRole ?? null,
    })
  })
}

export async function adminUpdateUser(
  id: string,
  input: AdminUpdateUserInput,
): Promise<SafeResult<AdminUserSummary>> {
  return toSafeResult("adminUpdateUser", { userId: id }, async () => {
    const session = await requireAdmin()
    const userId = adminUserIdSchema.parse(id)
    const data = adminUpdateUserSchema.parse(input)

    type MembershipChange =
      | { kind: "none" }
      | { kind: "updated"; organizationName: string; accessTier: string; orgRole: string }
      | { kind: "replaced"; previousOrganization: string | null; grant: MembershipGrant }
      | { kind: "removed"; previousOrganization: string | null }

    let outcome: {
      before: { email: string; name: string; role: UserRole }
      user: { id: string; name: string; email: string; role: UserRole; createdAt: Date }
      emailChanged: boolean
      roleChanged: boolean
      membership: MembershipChange
      membershipAfter: { accessTier: AccessTierValue | null; orgRole: string | null }
      sessionsRevoked: number
    }
    try {
      outcome = await prisma.$transaction(async (tx) => {
        const before = await tx.user.findUnique({
          where: { id: userId },
          select: {
            email: true,
            name: true,
            role: true,
            members: {
              orderBy: PRIMARY_MEMBERSHIP_ORDER,
              select: PRIMARY_MEMBERSHIP_SELECT,
            },
          },
        })
        if (!before) throw new Error("User not found.")

        const nextRole = data.role ?? before.role
        const roleChanged = nextRole !== before.role
        if (before.role === "admin" && roleChanged) {
          assertNotSelf([userId], session.user.id, "demote")
          await lockAndAssertAdminsRemain(tx, [userId])
        }

        const current = before.members[0] ?? null
        const currentOrgName = current?.organization?.name ?? null
        let membership: MembershipChange = { kind: "none" }
        let membershipAfter: { accessTier: AccessTierValue | null; orgRole: string | null } = {
          accessTier: current?.accessTier ?? null,
          orgRole: current?.role ?? null,
        }

        if (nextRole === "admin") {
          if (before.members.length > 0 && roleChanged) {
            if (!data.confirmRemoveMembership) {
              throw new Error(
                `Making this user a platform admin removes their membership in ` +
                  `${currentOrgName ?? "their organization"}. Confirm to continue.`,
              )
            }
            await assertOrgsKeepAnAdmin(tx, [userId])
            await clearMemberships(tx, userId)
            membership = { kind: "removed", previousOrganization: currentOrgName }
            membershipAfter = { accessTier: null, orgRole: null }
          } else if (data.accessTier || data.orgRole) {
            throw new Error("Platform admins have no organization access tier to change.")
          }
        } else {
          const requestedId = nextRole === "facility" ? data.facilityId : data.vendorId
          const currentTenantId =
            nextRole === "facility"
              ? current?.organization?.facility?.id
              : current?.organization?.vendor?.id
          const replacing =
            roleChanged || (!!requestedId && requestedId !== currentTenantId)

          if (replacing) {
            if (!requestedId) {
              throw new Error(
                `Moving this user to the ${nextRole} portal requires choosing ` +
                  `the ${nextRole} they belong to.`,
              )
            }
            const target = await resolveTenantTarget(
              tx,
              nextRole,
              data.facilityId,
              data.vendorId,
            )
            if (!target) throw new Error(`Choose the ${nextRole} this user belongs to.`)
            await assertOrgsKeepAnAdmin(tx, [userId], target.organizationId)
            await clearMemberships(tx, userId)
            const grant = await grantMembership(tx, userId, target, {
              accessTier: data.accessTier,
              orgRole: data.orgRole,
            })
            membership = { kind: "replaced", previousOrganization: currentOrgName, grant }
            membershipAfter = { accessTier: grant.accessTier, orgRole: grant.orgRole }
          } else if (data.accessTier || data.orgRole) {
            if (!current) {
              throw new Error("This user has no organization membership to change.")
            }
            const accessTier = data.accessTier ?? current.accessTier
            const orgRole = data.orgRole ?? current.role
            if (
              ORG_ADMIN_ROLES.has(baseOrgRole(current.role)) &&
              !ORG_ADMIN_ROLES.has(baseOrgRole(orgRole))
            ) {
              await assertLeavesAnOrgAdmin(
                tx,
                current.organizationId,
                current.id,
                currentOrgName ?? "this organization",
              )
            }
            await tx.member.updateMany({
              where: { id: current.id, userId },
              data: { accessTier, role: orgRole },
            })
            membership = {
              kind: "updated",
              organizationName: currentOrgName ?? "",
              accessTier,
              orgRole,
            }
            membershipAfter = { accessTier, orgRole }
          }
        }

        const emailChanged =
          data.email !== undefined &&
          normalizeEmail(data.email) !== normalizeEmail(before.email)
        if (emailChanged && data.email !== undefined) {
          const clash = await tx.user.findFirst({
            where: {
              email: insensitiveEquals(data.email),
              NOT: { id: userId },
            },
            select: { id: true },
          })
          if (clash) throw new Error(EMAIL_IN_USE)
        }

        const user = await tx.user.update({
          where: { id: userId },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(emailChanged ? { email: data.email } : {}),
            ...(roleChanged ? { role: nextRole } : {}),
          },
          select: USER_SUMMARY_SELECT,
        })

        const mustRevoke =
          roleChanged ||
          emailChanged ||
          membership.kind === "replaced" ||
          membership.kind === "removed"
        const sessionsRevoked = mustRevoke
          ? (await tx.session.deleteMany({ where: { userId } })).count
          : 0

        return {
          before: { email: before.email, name: before.name, role: before.role },
          user,
          emailChanged,
          roleChanged,
          membership,
          membershipAfter,
          sessionsRevoked,
        }
      })
    } catch (err) {
      if (isMemberUserUniqueViolation(err)) throw new Error(USER_ALREADY_IN_ORG)
      if (isUniqueViolation(err)) throw new Error(EMAIL_IN_USE)
      throw err
    }

    const { before, user, emailChanged, roleChanged, membership, membershipAfter } = outcome
    const updatedFields = [
      ...(data.name !== undefined && data.name !== before.name ? ["name"] : []),
      ...(emailChanged ? ["email"] : []),
      ...(roleChanged ? ["role"] : []),
      ...(membership.kind !== "none" ? ["membership"] : []),
    ]

    await logAudit({
      userId: session.user.id,
      action: roleChanged
        ? "user.role_changed"
        : emailChanged
          ? "user.email_changed"
          : membership.kind === "updated"
            ? "user.access_changed"
            : "user.updated",
      entityType: "user",
      entityId: userId,
      metadata: {
        updatedFields,
        ...(roleChanged ? { previousRole: before.role, newRole: user.role } : {}),
        ...(emailChanged ? { previousEmail: before.email, newEmail: user.email } : {}),
        ...(membership.kind === "replaced"
          ? {
              previousOrganization: membership.previousOrganization,
              newOrganization: membership.grant.organizationName,
              accessTier: membership.grant.accessTier,
              orgRole: membership.grant.orgRole,
            }
          : {}),
        ...(membership.kind === "removed"
          ? { previousOrganization: membership.previousOrganization, membershipRemoved: true }
          : {}),
        ...(membership.kind === "updated"
          ? {
              organization: membership.organizationName,
              accessTier: membership.accessTier,
              orgRole: membership.orgRole,
            }
          : {}),
        sessionsRevoked: outcome.sessionsRevoked,
      },
    })

    if (emailChanged && before.email) {
      try {
        const { adminEmailChangedEmail } = await import("@/lib/emails/render")
        const { sendEmail } = await import("@/lib/email")
        const { subject, html, text } = await adminEmailChangedEmail({
          userName: before.name,
          previousEmail: before.email,
          newEmail: user.email,
          changedByName: session.user.name,
        })
        await sendEmail({ to: before.email, subject, html, text })
      } catch (err) {
        console.error("[adminUpdateUser] email-change notice failed", err, {
          userId,
        })
      }
    }

    return serialize({
      ...user,
      createdAt: user.createdAt.toISOString(),
      ...membershipAfter,
    })
  })
}

export async function adminSetUserAccess(
  id: string,
  input: AdminSetUserAccessInput,
): Promise<SafeResult<AdminUserAccess>> {
  return toSafeResult("adminSetUserAccess", { userId: id }, async () => {
    const session = await requireAdmin()
    const userId = adminUserIdSchema.parse(id)
    const data = adminSetUserAccessSchema.parse(input)

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          role: true,
          members: {
            orderBy: PRIMARY_MEMBERSHIP_ORDER,
            take: 1,
            select: PRIMARY_MEMBERSHIP_SELECT,
          },
        },
      })
      if (!user) throw new Error("User not found.")
      if (user.role === "admin") {
        throw new Error("Platform admins have no organization access tier to change.")
      }
      const current = user.members[0]
      if (!current) throw new Error("This user has no organization membership to change.")

      const organizationName = current.organization?.name ?? "this organization"
      const accessTier = data.accessTier ?? current.accessTier
      const orgRole = data.orgRole ?? current.role
      if (
        ORG_ADMIN_ROLES.has(baseOrgRole(current.role)) &&
        !ORG_ADMIN_ROLES.has(baseOrgRole(orgRole))
      ) {
        await assertLeavesAnOrgAdmin(tx, current.organizationId, current.id, organizationName)
      }
      await tx.member.updateMany({
        where: { id: current.id, userId },
        data: { accessTier, role: orgRole },
      })
      return {
        organizationName,
        previousAccessTier: current.accessTier,
        previousOrgRole: current.role,
        accessTier,
        orgRole,
      }
    })

    await logAudit({
      userId: session.user.id,
      action: "user.access_changed",
      entityType: "user",
      entityId: userId,
      metadata: result,
    })

    return { accessTier: result.accessTier, orgRole: result.orgRole }
  })
}

export async function adminDeleteUser(id: string): Promise<SafeResult<AdminDeleteResult>> {
  return toSafeResult("adminDeleteUser", { userId: id }, async () => {
    const session = await requireAdmin()
    const userId = adminUserIdSchema.parse(id)
    assertNotSelf([userId], session.user.id, "delete")

    const target = await prisma.$transaction(async (tx) => {
      const found = await tx.user.findUnique({
        where: { id: userId },
        select: { email: true, role: true },
      })
      if (!found) throw new Error("User not found.")
      await lockAndAssertAdminsRemain(tx, [userId])
      await assertOrgsKeepAnAdmin(tx, [userId])

      const blockers = await describeDeleteBlockers(tx, [userId])
      if (blockers.length > 0) {
        throw new Error(
          `This user has ${blockers.join(", ")} and can't be deleted — that ` +
            `history has to stay attached to whoever performed it. Deactivate ` +
            `them instead: they lose access immediately and the record is kept.`,
        )
      }

      await tx.session.deleteMany({ where: { userId } })
      await tx.user.delete({ where: { id: userId } })
      return found
    })

    await logAudit({
      userId: session.user.id,
      action: "user.deleted",
      entityType: "user",
      entityId: userId,
      metadata: { email: target.email, role: target.role },
    })

    return { deleted: 1 }
  })
}

export async function adminBulkDeleteUsers(
  ids: string[],
): Promise<SafeResult<AdminDeleteResult>> {
  return toSafeResult("adminBulkDeleteUsers", { count: ids?.length }, async () => {
    const session = await requireAdmin()
    const userIds = [...new Set(adminUserIdsSchema.parse(ids))]
    assertNotSelf(userIds, session.user.id, "delete")

    const deleted = await prisma.$transaction(async (tx) => {
      await lockAndAssertAdminsRemain(tx, userIds)
      await assertOrgsKeepAnAdmin(tx, userIds)

      const blockers = await describeDeleteBlockers(tx, userIds)
      if (blockers.length > 0) {
        throw new Error(
          `Some of these users have ${blockers.join(", ")} and can't be deleted. ` +
            `Deactivate them instead to keep the record intact.`,
        )
      }

      await tx.session.deleteMany({ where: { userId: { in: userIds } } })
      const result = await tx.user.deleteMany({ where: { id: { in: userIds } } })
      return result.count
    })

    await logAudit({
      userId: session.user.id,
      action: "user.bulk_deleted",
      entityType: "user",
      entityId: userIds.join(","),
      metadata: { count: deleted, ids: userIds },
    })

    return { deleted }
  })
}

export async function adminSetUserActive(
  id: string,
  active: boolean,
): Promise<SafeResult<AdminUserActiveState>> {
  return toSafeResult("adminSetUserActive", { userId: id, active }, async () => {
    const session = await requireAdmin()
    const userId = adminUserIdSchema.parse(id)
    const makeActive = adminSetUserActiveSchema.parse(active)

    if (!makeActive) assertNotSelf([userId], session.user.id, "deactivate")

    const { user, revoked } = await prisma.$transaction(async (tx) => {
      if (!makeActive) {
        await lockAndAssertAdminsRemain(tx, [userId])
        await assertOrgsKeepAnAdmin(tx, [userId])
      }
      const updated = await tx.user.update({
        where: { id: userId },
        data: { deactivatedAt: makeActive ? null : new Date() },
        select: { ...USER_SUMMARY_SELECT, deactivatedAt: true },
      })
      const sessions = makeActive
        ? 0
        : (await tx.session.deleteMany({ where: { userId } })).count
      return { user: updated, revoked: sessions }
    })

    await logAudit({
      userId: session.user.id,
      action: makeActive ? "user.reactivated" : "user.deactivated",
      entityType: "user",
      entityId: userId,
      metadata: { email: user.email, role: user.role, sessionsRevoked: revoked },
    })

    return {
      id: user.id,
      deactivatedAt: user.deactivatedAt ? user.deactivatedAt.toISOString() : null,
    }
  })
}
