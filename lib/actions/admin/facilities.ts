"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import {
  adminCreateFacilitySchema,
  adminDeleteTenantSchema,
  adminUpdateFacilitySchema,
  type AdminCreateFacilityInput,
  type AdminDeleteTenantInput,
  type AdminUpdateFacilityInput,
} from "@/lib/validators/admin"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import {
  FACILITY_RELATION_POLICY,
  FACILITY_SCALAR_REFERENCES,
  activeMemberWhere,
  confirmsTenantName,
  deleteBlockedMessage,
  describeDeleteBlockers,
  describeScalarReferenceBlockers,
  relationCountSelect,
  unlinkDeactivatedMembers,
} from "@/lib/admin/tenant-delete"
import { tenantBillingBlocker } from "@/lib/admin/tenant-billing-guard"
import { diffFields } from "@/lib/admin/audit-diff"
import { insensitiveContains } from "@/lib/db/insensitive-equals"

export interface AdminFacilityRow {
  id: string
  name: string
  type: string
  city: string | null
  state: string | null
  beds: number | null
  status: string
  healthSystemName: string | null
  userCount: number
  contractCount: number
  createdAt: string
  canHaveUsers: boolean
}

const ADMIN_TENANT_PAGE_SIZE = 20
const ADMIN_TENANT_MAX_PAGE_SIZE = 200

export async function adminGetFacilities(input: {
  search?: string
  status?: string
  page?: number
  pageSize?: number
}): Promise<{
  facilities: AdminFacilityRow[]
  total: number
  catalogTotal: number
  activeTotal: number
  userTotal: number
  contractTotal: number
  page: number
  pageSize: number
  pageCount: number
  search: string
}> {
  await requireAdmin()
  const search = input.search?.trim() ?? ""
  const status = input.status
  const pageSize = Math.min(
    Math.max(Math.trunc(input.pageSize ?? ADMIN_TENANT_PAGE_SIZE), 1),
    ADMIN_TENANT_MAX_PAGE_SIZE,
  )

  const baseWhere: Prisma.FacilityWhereInput = {}
  if (status) baseWhere.status = status

  const where: Prisma.FacilityWhereInput = search
    ? { ...baseWhere, name: insensitiveContains(search) }
    : baseWhere

  const [statusGroups, searchMatchTotal, userTotal, contractTotal] =
    await Promise.all([
      prisma.facility.groupBy({ by: ["status"], _count: true, where: baseWhere }),
      search ? prisma.facility.count({ where }) : undefined,
      prisma.member.count({
        where: { organization: { facility: { is: baseWhere, isNot: null } } },
      }),
      prisma.contract.count({
        where: { facility: { is: baseWhere, isNot: null } },
      }),
    ])

  const catalogTotal = statusGroups.reduce((sum, g) => sum + g._count, 0)
  const activeTotal = statusGroups.find((g) => g.status === "active")?._count ?? 0
  const total = searchMatchTotal ?? catalogTotal

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(Math.trunc(input.page ?? 1), 1), pageCount)

  const facilities = await prisma.facility.findMany({
    where,
    include: {
      healthSystem: { select: { name: true } },
      _count: { select: { contracts: true } },
      organization: { include: { _count: { select: { members: true } } } },
    },
    orderBy: { name: "asc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  })

  return serialize({
    facilities: facilities.map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      canHaveUsers: f.organizationId !== null,
      city: f.city,
      state: f.state,
      beds: f.beds,
      status: f.status,
      healthSystemName: f.healthSystem?.name ?? null,
      userCount: f.organization?._count?.members ?? 0,
      contractCount: f._count.contracts,
      createdAt: f.createdAt.toISOString(),
    })),
    total,
    catalogTotal,
    activeTotal,
    userTotal,
    contractTotal,
    page,
    pageSize,
    pageCount,
    search,
  })
}

async function provisionOrganization(
  tx: Prisma.TransactionClient,
  name: string,
): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "org"

  for (let attempt = 0; attempt < 25; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${attempt + 1}`
    const clash = await tx.organization.findUnique({
      where: { slug },
      select: { id: true },
    })
    if (clash) continue
    const org = await tx.organization.create({ data: { name, slug } })
    return org.id
  }
  throw new Error(
    `Could not derive a unique organization slug from "${name}". Rename it slightly.`,
  )
}

type TenantRef = Pick<AdminFacilityRow, "id" | "name">
type DeletedTenant = Pick<AdminFacilityRow, "id">

export async function adminCreateFacility(
  input: AdminCreateFacilityInput,
): Promise<SafeResult<TenantRef>> {
  return toSafeResult("adminCreateFacility", { name: input?.name }, async () => {
    const session = await requireAdmin()
    const data = adminCreateFacilitySchema.parse(input)

    const facility = await prisma.$transaction(async (tx) => {
      const organizationId = await provisionOrganization(tx, data.name)
      return tx.facility.create({ data: { ...data, organizationId } })
    })

    await logAudit({
      userId: session.user.id,
      action: "facility.created",
      entityType: "facility",
      entityId: facility.id,
      metadata: { name: facility.name },
    })

    return { id: facility.id, name: facility.name }
  })
}

export async function adminUpdateFacility(
  id: string,
  input: AdminUpdateFacilityInput,
): Promise<SafeResult<TenantRef>> {
  return toSafeResult("adminUpdateFacility", { facilityId: id }, async () => {
    const session = await requireAdmin()
    const data = adminUpdateFacilitySchema.parse(input)

    const before = await prisma.facility.findUnique({
      where: { id },
      select: { name: true, type: true, address: true, city: true, state: true, zip: true, beds: true, healthSystemId: true, status: true },
    })
    if (!before) throw new Error("Facility not found")

    const facility = await prisma.facility.update({ where: { id }, data })

    const changes = diffFields(before, data)
    await logAudit({
      userId: session.user.id,
      action: "facility.updated",
      entityType: "facility",
      entityId: id,
      metadata: { name: facility.name, changes },
    })

    return { id: facility.id, name: facility.name }
  })
}

export async function adminDeleteFacility(
  input: AdminDeleteTenantInput,
): Promise<SafeResult<DeletedTenant>> {
  return toSafeResult("adminDeleteFacility", { facilityId: input?.id }, async () => {
    const session = await requireAdmin()
    const { id, confirmName } = adminDeleteTenantSchema.parse(input)

    const target = await prisma.facility.findUnique({
      where: { id },
      select: { name: true, organizationId: true },
    })
    if (!target) throw new Error("Facility not found")
    if (!confirmsTenantName(target.name, confirmName)) {
      throw new Error(
        `Deletion not confirmed: type the facility name "${target.name}" exactly to delete it.`,
      )
    }
    const billingBlocker = await tenantBillingBlocker("facility", target.name, target.organizationId)
    if (billingBlocker) throw new Error(billingBlocker)

    const removed = await prisma.$transaction(
      async (tx) => {
        const facility = await tx.facility.findUnique({
          where: { id },
          select: {
            name: true,
            organizationId: true,
            _count: { select: relationCountSelect(FACILITY_RELATION_POLICY) },
          },
        })
        if (!facility) throw new Error("Facility not found")
        if (!confirmsTenantName(facility.name, confirmName)) {
          throw new Error(
            `Deletion not confirmed: type the facility name "${facility.name}" exactly to delete it.`,
          )
        }

        const memberCount = facility.organizationId
          ? await tx.member.count({ where: activeMemberWhere(facility.organizationId) })
          : 0
        const blockers = [
          ...describeDeleteBlockers(FACILITY_RELATION_POLICY, facility._count, memberCount),
          ...(await describeScalarReferenceBlockers(tx, FACILITY_SCALAR_REFERENCES, id)),
        ]
        if (blockers.length > 0) {
          throw new Error(deleteBlockedMessage("facility", facility.name, blockers))
        }

        await tx.featureFlag.deleteMany({ where: { facilityId: id } })
        await tx.facilityAssignment.deleteMany({ where: { facilityId: id } })
        await tx.rebateInsightCache.deleteMany({ where: { facilityId: id } })
        await tx.facility.delete({ where: { id } })

        let invitationsRemoved = 0
        let deactivatedMembersUnlinked = 0
        if (facility.organizationId) {
          const orgId = facility.organizationId
          deactivatedMembersUnlinked = await unlinkDeactivatedMembers(tx, orgId)
          await tx.session.updateMany({
            where: { activeOrganizationId: orgId },
            data: { activeOrganizationId: null },
          })
          invitationsRemoved = (
            await tx.invitation.deleteMany({ where: { organizationId: orgId } })
          ).count
          await tx.organization.delete({ where: { id: orgId } })
        }

        return {
          name: facility.name,
          organizationId: facility.organizationId,
          invitationsRemoved,
          deactivatedMembersUnlinked,
        }
      },
      { isolationLevel: "Serializable" },
    )

    await logAudit({
      userId: session.user.id,
      action: "facility.deleted",
      entityType: "facility",
      entityId: id,
      metadata: removed,
    })

    return { id }
  })
}

export async function adminGetFacilityOptions(): Promise<
  { id: string; name: string; canHaveUsers: boolean }[]
> {
  await requireAdmin()
  const facilities = await prisma.facility.findMany({
    select: { id: true, name: true, organizationId: true },
    orderBy: { name: "asc" },
  })
  return facilities.map((f) => ({
    id: f.id,
    name: f.name,
    canHaveUsers: f.organizationId !== null,
  }))
}
