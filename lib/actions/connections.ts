"use server"

import { prisma } from "@/lib/db"
import { primaryMembershipOf } from "@/lib/auth/membership"
import { requireAuth } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import type { ConnectionStatus, ConnectionMode } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { insensitiveContains, insensitiveEquals } from "@/lib/db/insensitive-equals"

async function resolveCallerOrgIdentity(userId: string): Promise<
  | {
      kind: "facility"
      facilityId: string
      facilityName: string
    }
  | {
      kind: "vendor"
      vendorId: string
      vendorName: string
    }
  | null
> {
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    include: {
      organization: { include: { facility: true, vendor: true } },
    },
  })
  const facility = member?.organization?.facility
  if (facility) {
    return {
      kind: "facility",
      facilityId: facility.id,
      facilityName: facility.name,
    }
  }
  const vendor = member?.organization?.vendor
  if (vendor) {
    return { kind: "vendor", vendorId: vendor.id, vendorName: vendor.name }
  }
  return null
}

export interface ConnectionData {
  id: string
  facilityId: string
  facilityName: string
  vendorId: string
  vendorName: string
  status: ConnectionStatus
  mode: ConnectionMode
  autoActivateContracts: boolean
  inviteType: string
  invitedByEmail: string
  invitedAt: string
  respondedAt: string | null
  message: string | null
}

export async function getConnections(input: {
  facilityId?: string
  vendorId?: string
  status?: ConnectionStatus
}): Promise<ConnectionData[]> {
  const session = await requireAuth()
  const identity = await resolveCallerOrgIdentity(session.user.id)
  if (!identity) return []
  const { status } = input
  const scopeWhere =
    identity.kind === "facility"
      ? { facilityId: identity.facilityId }
      : { vendorId: identity.vendorId }
  const where = {
    ...scopeWhere,
    ...(status ? { status } : {}),
  }

  const connections = await prisma.connection.findMany({
    where,
    orderBy: { invitedAt: "desc" },
  })

  return serialize(connections.map((c) => ({
    id: c.id,
    facilityId: c.facilityId,
    facilityName: c.facilityName,
    vendorId: c.vendorId,
    vendorName: c.vendorName,
    status: c.status,
    mode: c.mode,
    autoActivateContracts: c.autoActivateContracts,
    inviteType: c.inviteType,
    invitedByEmail: c.invitedByEmail,
    invitedAt: c.invitedAt.toISOString(),
    respondedAt: c.respondedAt?.toISOString() ?? null,
    message: c.message,
  })))
}

export async function sendConnectionInvite(input: {
  fromType?: "facility" | "vendor"
  fromId?: string
  fromName?: string
  toEmail: string
  toName: string
  toId?: string
  message?: string
}): Promise<ConnectionData> {
  const session = await requireAuth()
  await requireCan("settings.manage")
  const identity = await resolveCallerOrgIdentity(session.user.id)
  if (!identity) {
    throw new Error(
      "Not authorized: caller is not a member of any facility or vendor org",
    )
  }

  const inviteType =
    identity.kind === "facility" ? "facility_to_vendor" : "vendor_to_facility"

  let facilityId: string
  let facilityName: string
  let vendorId: string
  let vendorName: string

  if (identity.kind === "facility") {
    facilityId = identity.facilityId
    facilityName = identity.facilityName
    const trimmedName = input.toName?.trim() ?? ""
    // auth-scope-scanner-skip: the invite TARGET is intentionally unscoped — an invite exists precisely to reach a counterparty you have no relationship with yet, so there is no ownership predicate to apply. Safety comes from three places instead: (1) the invite's ORIGIN is derived from the session via resolveCallerOrgIdentity and can never be supplied from the wire (Charles audit Iter4-B2); (2) the row is created `pending`, which grants nothing; (3) acceptConnection is recipient-only, so the sender cannot accept its own invite and manufacture an accepted connection. Changing any of those three makes this line unsafe.
    const vendor = input.toId
      // auth-scope-scanner-skip: invite target is unscoped BY DESIGN — see the three-part justification directly above.
      ? await prisma.vendor.findUnique({ where: { id: input.toId } })
      : await prisma.vendor.findFirst({
          where: {
            OR: [
              ...(trimmedName
                ? [{ name: insensitiveEquals(trimmedName) }]
                : []),
              ...(input.toEmail ? [{ contactEmail: input.toEmail }] : []),
            ],
          },
        })
    vendorId = vendor?.id ?? ""
    vendorName = vendor?.name ?? trimmedName
    if (!vendorId) {
      throw new Error(
        `No vendor matches "${trimmedName || input.toEmail}" exactly. Pick one from the suggestions as you type — the name has to match in full, so a partial name like "Lighthouse" will not resolve on its own. If they are genuinely not on the platform yet, ask them to register and resend.`,
      )
    }
  } else {
    vendorId = identity.vendorId
    vendorName = identity.vendorName
    const trimmedName = input.toName?.trim() ?? ""
    // auth-scope-scanner-skip: the invite TARGET is intentionally unscoped — an invite exists precisely to reach a counterparty you have no relationship with yet, so there is no ownership predicate to apply. Safety comes from three places instead: (1) the invite's ORIGIN is derived from the session via resolveCallerOrgIdentity and can never be supplied from the wire (Charles audit Iter4-B2); (2) the row is created `pending`, which grants nothing; (3) acceptConnection is recipient-only, so the sender cannot accept its own invite and manufacture an accepted connection. Changing any of those three makes this line unsafe.
    const facility = input.toId
      // auth-scope-scanner-skip: invite target is unscoped BY DESIGN — see the three-part justification directly above.
      ? await prisma.facility.findUnique({ where: { id: input.toId } })
      : await prisma.facility.findFirst({
      where: {
        OR: [
          ...(trimmedName
            ? [{ name: insensitiveEquals(trimmedName) }]
            : []),
          ...(input.toEmail
            ? [
                {
                  organization: {
                    members: { some: { user: { email: input.toEmail } } },
                  },
                },
              ]
            : []),
        ],
      },
    })
    facilityId = facility?.id ?? ""
    facilityName = facility?.name ?? trimmedName
    if (!facilityId) {
      throw new Error(
        `No facility matches "${trimmedName || input.toEmail}" exactly. Pick one from the suggestions as you type — the name has to match in full, so a partial name like "Lighthouse" will not resolve on its own. If they are genuinely not on the platform yet, ask them to register and resend.`,
      )
    }
  }

  const connection = await prisma.connection.create({
    data: {
      facilityId,
      facilityName,
      vendorId,
      vendorName,
      status: "pending",
      inviteType: inviteType as "facility_to_vendor" | "vendor_to_facility",
      invitedBy: session.user.id,
      invitedByEmail: session.user.email,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      message: input.message,
      mode: "one_way",
    },
  })

  return serialize({
    id: connection.id,
    facilityId: connection.facilityId,
    facilityName: connection.facilityName,
    vendorId: connection.vendorId,
    vendorName: connection.vendorName,
    status: connection.status,
    mode: connection.mode,
    autoActivateContracts: connection.autoActivateContracts,
    inviteType: connection.inviteType,
    invitedByEmail: connection.invitedByEmail,
    invitedAt: connection.invitedAt.toISOString(),
    respondedAt: null,
    message: connection.message,
  })
}

async function assertCallerOnConnection(
  userId: string,
  connectionId: string,
): Promise<void> {
  const connection = await prisma.connection.findUniqueOrThrow({
    where: { id: connectionId },
    select: { facilityId: true, vendorId: true },
  })
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const callerFacilityId = member?.organization?.facility?.id
  const callerVendorId = member?.organization?.vendor?.id
  if (
    connection.facilityId !== callerFacilityId &&
    connection.vendorId !== callerVendorId
  ) {
    throw new Error("Not authorized: not a party to this connection")
  }
}

async function assertCallerIsInviteRecipient(
  userId: string,
  connectionId: string,
): Promise<{ facilityId: string; vendorId: string }> {
  const member = await prisma.member.findFirst({
    ...primaryMembershipOf(userId),
    include: { organization: { include: { facility: true, vendor: true } } },
  })
  const callerFacilityId = member?.organization?.facility?.id
  const callerVendorId = member?.organization?.vendor?.id

  const connection = callerFacilityId
    ? await prisma.connection.findFirst({
        where: { id: connectionId, facilityId: callerFacilityId },
        select: { facilityId: true, vendorId: true, inviteType: true },
      })
    : callerVendorId
      ? await prisma.connection.findFirst({
          where: { id: connectionId, vendorId: callerVendorId },
          select: { facilityId: true, vendorId: true, inviteType: true },
        })
      : null
  if (!connection) {
    throw new Error("Not authorized: not a party to this connection")
  }
  const callerIsRecipient =
    connection.inviteType === "vendor_to_facility"
      ? connection.facilityId === callerFacilityId
      : connection.vendorId === callerVendorId
  if (!callerIsRecipient) {
    throw new Error(
      "Not authorized: only the invited party can accept this connection",
    )
  }
  return { facilityId: connection.facilityId, vendorId: connection.vendorId }
}

export async function acceptConnection(connectionId: string): Promise<void> {
  const session = await requireAuth()
  await requireCan("settings.manage")
  const { facilityId, vendorId } = await assertCallerIsInviteRecipient(
    session.user.id,
    connectionId,
  )

  const accepted = await prisma.connection.updateMany({
    where: { id: connectionId, facilityId, vendorId, status: "pending" },
    data: {
      status: "accepted",
      respondedAt: new Date(),
      respondedBy: session.user.id,
    },
  })
  if (accepted.count !== 1) {
    throw new Error(
      "This invitation is no longer pending — ask the other party to send a new one.",
    )
  }
}

export async function rejectConnection(connectionId: string): Promise<void> {
  const session = await requireAuth()
  await requireCan("settings.manage")
  await assertCallerOnConnection(session.user.id, connectionId)

  await prisma.connection.update({
    where: { id: connectionId },
    data: { status: "rejected", respondedAt: new Date() },
  })
}

export async function removeConnection(connectionId: string): Promise<void> {
  const session = await requireAuth()
  await requireCan("settings.manage")
  await assertCallerOnConnection(session.user.id, connectionId)
  await prisma.connection.delete({ where: { id: connectionId } })
}

export interface ConnectionInviteTarget {
  id: string
  name: string
  related: boolean
}

export async function searchConnectionTargets(
  query: string,
): Promise<ConnectionInviteTarget[]> {
  const session = await requireAuth()
  const identity = await resolveCallerOrgIdentity(session.user.id)
  if (!identity) return []

  const q = query.trim()
  if (q.length < 2) return []

  const select = { id: true, name: true } as const
  const where = { name: insensitiveContains(q) }

  if (identity.kind === "vendor") {
    const { vendorRelatedFacilityWhere } = await import(
      "@/lib/vendors/related-facilities"
    )
    const [matches, related] = await Promise.all([
      prisma.facility.findMany({ where, select, orderBy: { name: "asc" }, take: 10 }),
      prisma.facility.findMany({
        where: { AND: [where, vendorRelatedFacilityWhere(identity.vendorId)] },
        select: { id: true },
      }),
    ])
    const relatedIds = new Set(related.map((r) => r.id))
    return matches
      .map((m) => ({ ...m, related: relatedIds.has(m.id) }))
      .sort((a, b) => Number(b.related) - Number(a.related) || a.name.localeCompare(b.name))
  }

  const vendors = await prisma.vendor.findMany({
    where,
    select,
    orderBy: { name: "asc" },
    take: 10,
  })
  const relatedVendorIds = new Set(
    (
      await prisma.contract.findMany({
        where: { facilityId: identity.facilityId },
        select: { vendorId: true },
        distinct: ["vendorId"],
      })
    ).map((c) => c.vendorId),
  )
  return vendors
    .map((v) => ({ ...v, related: relatedVendorIds.has(v.id) }))
    .sort((a, b) => Number(b.related) - Number(a.related) || a.name.localeCompare(b.name))
}
