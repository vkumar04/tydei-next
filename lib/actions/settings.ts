"use server"

import { unstable_rethrow } from "next/navigation"
import { headers } from "next/headers"
import { z } from "zod"
import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { APIError } from "better-auth/api"
import { auth } from "@/lib/auth-server"
import { trackEmailDelivery } from "@/lib/emails/auth-delivery"
import type { SafeResult } from "@/lib/actions/safe-result"
import { failAction, UserFacingError } from "@/lib/action-result"
import { clearTenantGrants } from "@/lib/auth/tenant-grants"
import {
  requireAuth,
  requireFacility,
  requireVendor,
} from "@/lib/actions/auth"
import {
  notificationPreferencesSchema,
  updateFacilityProfileSchema,
  updateVendorProfileSchema,
  type UpdateFacilityProfileInput,
  type UpdateVendorProfileInput,
  type NotificationPreferences,
} from "@/lib/validators/settings"
import {
  parseNotificationPrefs,
  parseUserNotificationPrefs,
  withUserNotificationPrefs,
  withOrgNotificationPrefs,
} from "@/lib/notifications/prefs"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import { rateLimit } from "@/lib/rate-limit"
import { requireCan } from "@/lib/actions/auth-permissions"
import { ACCESS_TIERS, type AccessTier } from "@/lib/auth/permissions"

const INVITE_LIMIT_PER_HOUR = 20

async function sendInvitation(
  body: {
    email: string
    role: "admin" | "member"
    organizationId: string
    resend?: boolean
  },
  accessTier: AccessTier | null = null,
  actorUserId: string | null = null,
): Promise<SafeResult<null>> {
  try {
    const requestHeaders = await headers()
    const { result, emailFailed } = await trackEmailDelivery(() =>
      auth.api.createInvitation({ body, headers: requestHeaders }),
    )
    if (accessTier && result?.id) {
      await prisma.invitation.updateMany({
        where: { id: result.id, organizationId: body.organizationId },
        data: { accessTier },
      })
    }
    if (actorUserId && result?.id) {
      await logAudit({
        userId: actorUserId,
        action: body.resend ? "invitation.resent" : "invitation.created",
        entityType: "invitation",
        entityId: result.id,
        metadata: {
          organizationId: body.organizationId,
          role: body.role,
          accessTier: accessTier ?? "user",
        },
      })
    }
    if (emailFailed) {
      return {
        ok: false,
        error:
          "The invitation was saved, but the email could not be sent. Resend it from the pending invitations list.",
        code: "EMAIL_NOT_SENT",
      }
    }
    return { ok: true, data: null }
  } catch (err) {
    if (err instanceof APIError && err.message) return { ok: false, error: err.message }
    throw err
  }
}


const accessTierSchema = z.enum(ACCESS_TIERS as unknown as [AccessTier, ...AccessTier[]])

const inviteRoleSchema = z.enum(["admin", "member"])
const updateRoleSchema = z.enum(["admin", "member"])

const inviteTeamMemberInputSchema = z.object({
  organizationId: z.string().min(1),
  email: z.email(),
  role: inviteRoleSchema,
  accessTier: accessTierSchema.default("user"),
})

const safeRoleSegment = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, "Role segments must be alphanumeric")

const inviteVendorTeamMemberInputSchema = z.object({
  organizationId: z.string().min(1),
  email: z.email(),
  role: inviteRoleSchema,
  subRole: safeRoleSegment,
})

function baseRoleSegment(role: string): string {
  return role.includes(":") ? (role.split(":")[0] ?? role) : role
}

async function assertNotLastAdmin(
  organizationId: string,
  targetMemberId: string,
): Promise<void> {
  // auth-scope-scanner-skip: post-fetch org equality check below.
  const target = await prisma.member.findUnique({
    where: { id: targetMemberId },
    select: { role: true, organizationId: true },
  })
  if (!target || target.organizationId !== organizationId) return
  const targetBase = baseRoleSegment(target.role)
  if (targetBase !== "admin" && targetBase !== "owner") return

  const members = await prisma.member.findMany({
    where: { organizationId },
    select: { role: true },
  })
  const adminCount = members.filter((m) =>
    ["admin", "owner"].includes(baseRoleSegment(m.role)),
  ).length
  if (adminCount <= 1) {
    throw new Error("Cannot remove the last admin of this organization")
  }
}

async function assertNotLastSuper(
  organizationId: string,
  targetMemberId: string,
): Promise<void> {
  const supers = await prisma.member.findMany({
    where: { organizationId, accessTier: "super" },
    select: { id: true },
  })
  if (supers.length <= 1 && supers.some((m) => m.id === targetMemberId)) {
    throw new Error("Cannot remove the last Super user of this organization")
  }
}

export interface FacilityProfile {
  id: string
  name: string
  type: string
  address: string | null
  city: string | null
  state: string | null
  zip: string | null
  beds: number | null
  organizationId: string | null
  healthSystemName: string | null
}

export async function getFacilityProfile(_facilityId?: string): Promise<FacilityProfile> {
  const { facility: sessionFacility } = await requireFacility()

  // auth-scope-scanner-skip: id is the session facility's own id.
  const facility = await prisma.facility.findUniqueOrThrow({
    where: { id: sessionFacility.id },
    include: { healthSystem: { select: { name: true } } },
  })

  return serialize({
    id: facility.id,
    name: facility.name,
    type: facility.type,
    address: facility.address,
    city: facility.city,
    state: facility.state,
    zip: facility.zip,
    beds: facility.beds,
    organizationId: facility.organizationId,
    healthSystemName: facility.healthSystem?.name ?? null,
  })
}

export async function updateFacilityProfile(
  _facilityId: string,
  input: UpdateFacilityProfileInput
): Promise<void> {
  const { facility } = await requireFacility()
  await requireCan("settings.manage")
  const data = updateFacilityProfileSchema.parse(input)

  await prisma.facility.update({
    where: { id: facility.id },
    data: {
      name: data.name,
      type: data.type,
      address: data.address,
      city: data.city,
      state: data.state,
      zip: data.zip,
      beds: data.beds,
    },
  })
}

export interface VendorProfile {
  id: string
  name: string
  displayName: string | null
  logoUrl: string | null
  contactName: string | null
  contactEmail: string | null
  contactPhone: string | null
  website: string | null
  address: string | null
  division: string | null
  organizationId: string | null
}

export async function getVendorProfile(_vendorId?: string): Promise<VendorProfile> {
  const { vendor: sessionVendor } = await requireVendor()

  // auth-scope-scanner-skip: id is the session vendor's own id.
  const vendor = await prisma.vendor.findUniqueOrThrow({
    where: { id: sessionVendor.id },
  })

  return serialize({
    id: vendor.id,
    name: vendor.name,
    displayName: vendor.displayName,
    logoUrl: vendor.logoUrl,
    contactName: vendor.contactName,
    contactEmail: vendor.contactEmail,
    contactPhone: vendor.contactPhone,
    website: vendor.website,
    address: vendor.address,
    division: vendor.division,
    organizationId: vendor.organizationId,
  })
}

export async function updateVendorProfile(
  _vendorId: string,
  input: UpdateVendorProfileInput
): Promise<void> {
  await requireCan("settings.manage")
  const data = updateVendorProfileSchema.parse(input)
  const session = await requireAuth()
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })

  let targetVendorId: string
  if (user?.role === "admin") {
    // auth-scope-scanner-skip: requireAuth + UserRole "admin" gate above.
    const vendor = await prisma.vendor.findUniqueOrThrow({
      where: { id: _vendorId },
      select: { id: true },
    })
    targetVendorId = vendor.id
  } else {
    if (user?.role !== "vendor") {
      throw new Error("Not authorized: requires admin or vendor organization admin")
    }
    const member = await prisma.member.findFirst({
      ...primaryMembershipOf(session.user.id),
      select: {
        role: true,
        organization: { select: { vendor: { select: { id: true } } } },
      },
    })
    const sessionVendor = member?.organization?.vendor
    if (!sessionVendor) {
      throw new Error("Not authorized: caller is not a member of a vendor organization")
    }
    const base = baseRoleSegment(member.role)
    if (base !== "owner" && base !== "admin") {
      throw new UserFacingError("Not authorized: requires admin or owner role")
    }
    targetVendorId = sessionVendor.id
  }

  // auth-scope-scanner-skip: targetVendorId is either admin-gated or the caller's own session vendor (see branch above).
  await prisma.vendor.update({
    where: { id: targetVendorId },
    data: {
      name: data.name,
      displayName: data.displayName || null,
      logoUrl: data.logoUrl || null,
      contactName: data.contactName || null,
      contactEmail: data.contactEmail || null,
      contactPhone: data.contactPhone || null,
      website: data.website || null,
      address: data.address || null,
      division: data.division || null,
    },
  })
}

async function sessionOrganization(): Promise<{
  organizationId: string
  metadata: string | null
} | null> {
  const session = await requireAuth()
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(session.user.id),
    select: {
      organizationId: true,
      organization: { select: { metadata: true } },
    },
  })
  if (!member?.organizationId) return null
  return {
    organizationId: member.organizationId,
    metadata: member.organization?.metadata ?? null,
  }
}

export async function getNotificationPreferences(
  _entityId?: string
): Promise<NotificationPreferences> {
  const org = await sessionOrganization()
  return parseNotificationPrefs(org?.metadata)
}

export async function updateNotificationPreferences(
  _entityId: string,
  prefs: NotificationPreferences
): Promise<void> {
  const parsedPrefs = notificationPreferencesSchema.parse(prefs)
  await requireCan("settings.manage")
  const org = await sessionOrganization()
  if (!org) return

  await updateOrganizationMetadataLocked(org.organizationId, (metadata) =>
    withOrgNotificationPrefs(metadata, parsedPrefs),
  )
}

export async function getMyNotificationPreferences(): Promise<NotificationPreferences> {
  const session = await requireAuth()
  const org = await sessionOrganization()
  return parseUserNotificationPrefs(org?.metadata, session.user.id)
}

export async function updateMyNotificationPreferences(
  prefs: NotificationPreferences,
): Promise<SafeResult<null>> {
  try {
    const parsedPrefs = notificationPreferencesSchema.parse(prefs)
    const session = await requireAuth()
    const org = await sessionOrganization()
    if (!org) return { ok: false, error: "You are not a member of an organization" }
    await writeMyNotificationPrefs(org.organizationId, session.user.id, parsedPrefs)
    return { ok: true, data: null }
  } catch (err) {
    unstable_rethrow(err)
    return failAction(
      "[updateMyNotificationPreferences]",
      err,
      "Could not save notification preferences. Try again.",
    )
  }
}

async function writeMyNotificationPrefs(
  organizationId: string,
  userId: string,
  prefs: NotificationPreferences,
): Promise<void> {
  // read-only-guard-skip: writes only the caller's own notification preferences; the read-only tier may set them.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM organization WHERE id = ${organizationId} FOR UPDATE`
    // auth-scope-scanner-skip: org id comes from the session member row.
    const row = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { metadata: true },
    })
    // auth-scope-scanner-skip: org id comes from the session member row.
    await tx.organization.update({
      where: { id: organizationId },
      data: { metadata: withUserNotificationPrefs(row?.metadata, userId, prefs) },
    })
  })
}

async function updateOrganizationMetadataLocked(
  organizationId: string,
  next: (metadata: string | null) => string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM organization WHERE id = ${organizationId} FOR UPDATE`
    // auth-scope-scanner-skip: org id comes from the session member row.
    const row = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { metadata: true },
    })
    // auth-scope-scanner-skip: org id comes from the session member row.
    await tx.organization.update({
      where: { id: organizationId },
      data: { metadata: next(row?.metadata ?? null) },
    })
  })
}

export interface TeamMember {
  id: string
  userId: string
  name: string
  email: string
  image: string | null
  role: string
  accessTier: AccessTier
  createdAt: string
}

async function assertCallerIsMember(
  userId: string,
  organizationId: string,
): Promise<{ role: string }> {
  const callerMember = await prisma.member.findFirst({
    where: { userId, organizationId },
    select: { role: true },
  })
  if (!callerMember) {
    throw new UserFacingError("Not authorized: not a member of this organization")
  }
  return callerMember
}
async function assertCallerCanManage(
  userId: string,
  organizationId: string,
): Promise<{ role: string }> {
  const { role } = await assertCallerIsMember(userId, organizationId)
  const base = baseRoleSegment(role)
  if (base !== "owner" && base !== "admin") {
    throw new UserFacingError("Not authorized: requires admin or owner role")
  }
  return { role }
}

function assertOwnerProtected(targetRole: string, callerRole: string): void {
  if (
    baseRoleSegment(targetRole) === "owner" &&
    baseRoleSegment(callerRole) !== "owner"
  ) {
    throw new UserFacingError("Not authorized: only the owner can modify the owner")
  }
}

export async function getTeamMembers(organizationId: string): Promise<TeamMember[]> {
  const session = await requireAuth()
  await assertCallerIsMember(session.user.id, organizationId)

  const members = await prisma.member.findMany({
    where: { organizationId },
    include: {
      user: { select: { id: true, name: true, email: true, image: true } },
    },
    orderBy: { createdAt: "asc" },
  })

  return serialize(members.map((m) => ({
    id: m.id,
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    image: m.user.image,
    role: m.role,
    accessTier: m.accessTier,
    createdAt: m.createdAt.toISOString(),
  })))
}

export async function inviteTeamMember(input: {
  organizationId: string
  email: string
  role: string
  accessTier?: string
}): Promise<SafeResult<null>> {
  try {
    const parsed = inviteTeamMemberInputSchema.parse(input)
    const session = await requireAuth()
    await requireCan("members.manage")
    await assertCallerCanManage(session.user.id, parsed.organizationId)
    if (!withinInviteLimit(parsed.organizationId)) {
      return { ok: false, error: INVITE_LIMIT_MESSAGE }
    }
    return await sendInvitation(
      {
        email: parsed.email,
        role: parsed.role,
        organizationId: parsed.organizationId,
      },
      parsed.accessTier,
      session.user.id,
    )
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[inviteTeamMember]", err, "Could not send the invitation. Try again.", {
      organizationId: input.organizationId,
    })
  }
}

const INVITE_LIMIT_MESSAGE =
  "Too many invitations sent in the last hour — please try again later."

function withinInviteLimit(organizationId: string): boolean {
  return rateLimit(`invite:${organizationId}`, INVITE_LIMIT_PER_HOUR, 60 * 60_000).success
}

export interface PendingInvitation {
  id: string
  email: string
  role: string
  accessTier: AccessTier
  createdAt: string
  expiresAt: string
  expired: boolean
}

export async function getPendingInvitations(
  organizationId: string,
): Promise<PendingInvitation[]> {
  const session = await requireAuth()
  await requireCan("members.manage")
  await assertCallerCanManage(session.user.id, organizationId)
  const rows = await prisma.invitation.findMany({
    where: { organizationId, status: "pending" },
    select: {
      id: true,
      email: true,
      role: true,
      accessTier: true,
      createdAt: true,
      expiresAt: true,
    },
    orderBy: { createdAt: "desc" },
  })
  const now = Date.now()
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: baseRoleSegment(r.role ?? "member"),
    accessTier: r.accessTier ?? "user",
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    expired: r.expiresAt.getTime() <= now,
  }))
}

async function callerPendingInvitation(
  userId: string,
  invitationId: string,
): Promise<{
  id: string
  email: string
  role: string | null
  accessTier: AccessTier | null
  organizationId: string
  expiresAt: Date
}> {
  const callerMember = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    select: { organizationId: true },
  })
  if (!callerMember) {
    throw new UserFacingError("Not authorized: not a member of this organization")
  }
  const invitation = await prisma.invitation.findFirst({
    where: {
      id: invitationId,
      organizationId: callerMember.organizationId,
      status: "pending",
    },
    select: {
      id: true,
      email: true,
      role: true,
      accessTier: true,
      organizationId: true,
      expiresAt: true,
    },
  })
  if (!invitation) throw new UserFacingError("Invitation not found")
  await assertCallerCanManage(userId, invitation.organizationId)
  return invitation
}

const invitationIdSchema = z.string().min(1).max(128)

export async function resendTeamInvitation(
  invitationId: string,
): Promise<SafeResult<null>> {
  try {
    const id = invitationIdSchema.parse(invitationId)
    const session = await requireAuth()
    await requireCan("members.manage")
    const invitation = await callerPendingInvitation(session.user.id, id)
    if (!withinInviteLimit(invitation.organizationId)) {
      return { ok: false, error: INVITE_LIMIT_MESSAGE }
    }
    const role = inviteRoleSchema
      .catch("member")
      .parse(baseRoleSegment(invitation.role ?? "member"))
    const expired = invitation.expiresAt.getTime() <= Date.now()
    const sent = await sendInvitation(
      {
        email: invitation.email,
        role,
        organizationId: invitation.organizationId,
        resend: !expired,
      },
      invitation.accessTier,
      session.user.id,
    )
    if (expired && (sent.ok || sent.code === "EMAIL_NOT_SENT")) {
      const cancelled = await cancelInvitationViaAuth(invitation, {
        actorUserId: session.user.id,
        reason: "expired_resent",
      }).catch((err: unknown) => {
        unstable_rethrow(err)
        console.error("[resendTeamInvitation] cancelling the expired invitation threw", err, {
          invitationId: invitation.id,
        })
        return { ok: false as const, error: "Cancelling the expired invitation failed." }
      })
      if (!cancelled.ok) {
        console.error("[resendTeamInvitation] new invitation sent; the expired one was not cancelled", {
          invitationId: invitation.id,
          error: cancelled.error,
        })
      }
    }
    return sent
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[resendTeamInvitation]", err, "Could not resend the invitation. Try again.", {
      invitationId,
    })
  }
}

export async function cancelTeamInvitation(
  invitationId: string,
): Promise<SafeResult<null>> {
  try {
    const id = invitationIdSchema.parse(invitationId)
    const session = await requireAuth()
    await requireCan("members.manage")
    const invitation = await callerPendingInvitation(session.user.id, id)
    return await cancelInvitationViaAuth(invitation, {
      actorUserId: session.user.id,
      reason: "cancelled",
    })
  } catch (err) {
    unstable_rethrow(err)
    return failAction("[cancelTeamInvitation]", err, "Could not cancel the invitation. Try again.", {
      invitationId,
    })
  }
}

async function cancelInvitationViaAuth(
  invitation: {
    id: string
    organizationId: string
    role: string | null
    accessTier: AccessTier | null
  },
  audit: { actorUserId: string; reason: "cancelled" | "expired_resent" },
): Promise<SafeResult<null>> {
  try {
    await auth.api.cancelInvitation({
      body: { invitationId: invitation.id },
      headers: await headers(),
    })
  } catch (err) {
    if (err instanceof APIError && err.message) return { ok: false, error: err.message }
    throw err
  }
  await logAudit({
    userId: audit.actorUserId,
    action: "invitation.cancelled",
    entityType: "invitation",
    entityId: invitation.id,
    metadata: {
      organizationId: invitation.organizationId,
      role: baseRoleSegment(invitation.role ?? "member"),
      accessTier: invitation.accessTier ?? "user",
      reason: audit.reason,
    },
  })
  return { ok: true, data: null }
}

export async function removeTeamMember(memberId: string): Promise<void> {
  const session = await requireAuth()
  // auth-scope-scanner-skip: assertCallerCanManage(target.organizationId) below.
  const target = await prisma.member.findUniqueOrThrow({
    where: { id: memberId },
    select: { organizationId: true, role: true, userId: true },
  })
  await requireCan("members.manage")
  const caller = await assertCallerCanManage(session.user.id, target.organizationId)
  assertOwnerProtected(target.role, caller.role)
  await assertNotLastAdmin(target.organizationId, memberId)
  await assertNotLastSuper(target.organizationId, memberId)
  await prisma.$transaction(async (tx) => {
    await tx.member.delete({ where: { id: memberId } })
    await clearTenantGrants(tx, target.userId)
  })
}

export async function updateTeamMemberRole(
  memberId: string,
  role: string
): Promise<void> {
  const parsedRole = updateRoleSchema.parse(role)
  const session = await requireAuth()
  // auth-scope-scanner-skip: assertCallerCanManage(target.organizationId) below.
  const target = await prisma.member.findUniqueOrThrow({
    where: { id: memberId },
    select: { organizationId: true, role: true },
  })
  await requireCan("members.manage")
  const caller = await assertCallerCanManage(session.user.id, target.organizationId)
  assertOwnerProtected(target.role, caller.role)
  if (parsedRole !== "admin") {
    await assertNotLastAdmin(target.organizationId, memberId)
  }
  await prisma.member.update({
    where: { id: memberId },
    data: { role: parsedRole },
  })
}

export async function updateMemberAccessTier(
  memberId: string,
  tier: string,
): Promise<void> {
  const parsedTier = accessTierSchema.parse(tier)
  const session = await requireAuth()
  await requireCan("members.manage")
  // auth-scope-scanner-skip: assertCallerCanManage(target.organizationId) below.
  const target = await prisma.member.findUniqueOrThrow({
    where: { id: memberId },
    select: { organizationId: true, role: true },
  })
  const caller = await assertCallerCanManage(session.user.id, target.organizationId)
  assertOwnerProtected(target.role, caller.role)
  if (parsedTier !== "super") {
    await assertNotLastSuper(target.organizationId, memberId)
  }
  await prisma.member.update({
    where: { id: memberId },
    data: { accessTier: parsedTier },
  })
}

export interface FeatureFlagData {
  purchaseOrdersEnabled: boolean
  aiAgentEnabled: boolean
  vendorPortalEnabled: boolean
  advancedReportsEnabled: boolean
  caseCostingEnabled: boolean
}

export async function getFeatureFlags(_facilityId?: string): Promise<FeatureFlagData> {
  const { facility } = await requireFacility()

  const flags = await prisma.featureFlag.findUnique({
    where: { facilityId: facility.id },
  })

  return serialize({
    purchaseOrdersEnabled: flags?.purchaseOrdersEnabled ?? true,
    aiAgentEnabled: flags?.aiAgentEnabled ?? true,
    vendorPortalEnabled: flags?.vendorPortalEnabled ?? true,
    advancedReportsEnabled: flags?.advancedReportsEnabled ?? true,
    caseCostingEnabled: flags?.caseCostingEnabled ?? true,
  })
}

const featureFlagsUpdateSchema = z.object({
  purchaseOrdersEnabled: z.boolean().optional(),
  aiAgentEnabled: z.boolean().optional(),
  vendorPortalEnabled: z.boolean().optional(),
  advancedReportsEnabled: z.boolean().optional(),
  caseCostingEnabled: z.boolean().optional(),
})

export async function updateFeatureFlags(
  _facilityId: string,
  flags: Partial<FeatureFlagData>
): Promise<void> {
  const { facility } = await requireFacility()
  await requireCan("settings.manage")
  const parsed = featureFlagsUpdateSchema.parse(flags)

  await prisma.featureFlag.upsert({
    where: { facilityId: facility.id },
    create: { facilityId: facility.id, ...parsed },
    update: parsed,
  })
}

export interface VendorTeamMember extends TeamMember {
  subRole: string | null
}

export async function getVendorTeamMembers(
  organizationId: string
): Promise<VendorTeamMember[]> {
  const session = await requireVendor()
  await assertCallerIsMember(session.user.id, organizationId)

  const members = await prisma.member.findMany({
    where: { organizationId },
    include: {
      user: { select: { id: true, name: true, email: true, image: true } },
    },
    orderBy: { createdAt: "asc" },
  })

  return serialize(members.map((m) => {
    const [role, subRole] = m.role.includes(":") ? m.role.split(":") : [m.role, null]
    return {
      id: m.id,
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      image: m.user.image,
      role: role ?? m.role,
      subRole: subRole ?? null,
      accessTier: m.accessTier,
      createdAt: m.createdAt.toISOString(),
    }
  }))
}

export async function inviteVendorTeamMember(input: {
  organizationId: string
  email: string
  role: string
  subRole: string
}): Promise<SafeResult<null>> {
  const parsed = inviteVendorTeamMemberInputSchema.parse(input)
  const session = await requireAuth()
  await requireCan("members.manage")
  await assertCallerCanManage(session.user.id, parsed.organizationId)
  const { success: withinInviteLimit } = rateLimit(
    `invite:${parsed.organizationId}`,
    INVITE_LIMIT_PER_HOUR,
    60 * 60_000,
  )
  if (!withinInviteLimit) {
    throw new Error(
      "Too many invitations sent in the last hour — please try again later.",
    )
  }

  const concatenatedRole = `${parsed.role}:${parsed.subRole}` as "admin" | "member"
  return sendInvitation({
    email: parsed.email,
    role: concatenatedRole,
    organizationId: parsed.organizationId,
  })
}
