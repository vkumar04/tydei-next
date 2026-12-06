"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import {
  adminCreateVendorSchema,
  adminDeleteTenantSchema,
  adminUpdateVendorSchema,
  type AdminCreateVendorInput,
  type AdminDeleteTenantInput,
  type AdminUpdateVendorInput,
} from "@/lib/validators/admin"
import { serialize } from "@/lib/serialize"
import { isPrismaClientError, toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import {
  VENDOR_RELATION_POLICY,
  VENDOR_SCALAR_REFERENCES,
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
import {
  recomputeVendorCogPerDivision,
  type VendorCogMatchSummary,
} from "@/lib/cog/vendor-cog-recompute"
import { invalidateVendorAnalytics } from "@/lib/actions/analytics/_cache"

export interface AdminVendorRow {
  id: string
  name: string
  code: string | null
  contactName: string | null
  contactEmail: string | null
  status: string
  tier: string
  contractCount: number
  userCount: number
  divisionCount: number
  createdAt: string
  canHaveUsers: boolean
}

const ADMIN_TENANT_PAGE_SIZE = 20
const ADMIN_TENANT_MAX_PAGE_SIZE = 200

export async function adminGetVendors(input: {
  search?: string
  status?: string
  page?: number
  pageSize?: number
}): Promise<{
  vendors: AdminVendorRow[]
  total: number
  catalogTotal: number
  onboardedTotal: number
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

  const baseWhere: Prisma.VendorWhereInput = {}
  if (status) baseWhere.status = status

  const where: Prisma.VendorWhereInput = search
    ? { ...baseWhere, name: insensitiveContains(search) }
    : baseWhere

  const [statusGroups, searchMatchTotal, userTotal, contractTotal] =
    await Promise.all([
      prisma.vendor.groupBy({
        by: ["status"],
        _count: { _all: true, organizationId: true },
        where: baseWhere,
      }),
      search ? prisma.vendor.count({ where }) : undefined,
      prisma.member.count({
        where: { organization: { vendor: { is: baseWhere, isNot: null } } },
      }),
      prisma.contract.count({ where: { vendor: { is: baseWhere } } }),
    ])

  const catalogTotal = statusGroups.reduce((sum, g) => sum + g._count._all, 0)
  const onboardedTotal =
    statusGroups.find((g) => g.status === "active")?._count.organizationId ?? 0
  const total = searchMatchTotal ?? catalogTotal

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(Math.trunc(input.page ?? 1), 1), pageCount)

  const vendors = await prisma.vendor.findMany({
    where,
    include: {
      _count: { select: { contracts: true, divisions: true } },
      organization: { include: { _count: { select: { members: true } } } },
    },
    orderBy: { name: "asc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  })

  return serialize({
    vendors: vendors.map((v) => ({
      id: v.id,
      name: v.name,
      code: v.code,
      canHaveUsers: v.organizationId !== null,
      contactName: v.contactName,
      contactEmail: v.contactEmail,
      status: v.status,
      tier: v.tier,
      contractCount: v._count.contracts,
      userCount: v.organization?._count?.members ?? 0,
      divisionCount: v._count.divisions,
      createdAt: v.createdAt.toISOString(),
    })),
    total,
    catalogTotal,
    onboardedTotal,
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

type TenantRef = Pick<AdminVendorRow, "id" | "name">
type DeletedTenant = Pick<AdminVendorRow, "id">

export async function adminCreateVendor(
  input: AdminCreateVendorInput,
): Promise<SafeResult<TenantRef>> {
  return toSafeResult("adminCreateVendor", { name: input?.name }, async () => {
    const session = await requireAdmin()
    const data = adminCreateVendorSchema.parse(input)

    const vendor = await withVendorNameClash(data.name, () =>
      prisma.$transaction(async (tx) => {
        const organizationId = await provisionOrganization(tx, data.name)
        return tx.vendor.create({ data: { ...data, organizationId } })
      }),
    )

    await logAudit({
      userId: session.user.id,
      action: "vendor.created",
      entityType: "vendor",
      entityId: vendor.id,
      metadata: { name: vendor.name },
    })

    return { id: vendor.id, name: vendor.name }
  })
}

async function withVendorNameClash<T>(name: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (name && isPrismaClientError(err) && (err as { code?: unknown }).code === "P2002") {
      throw new Error(`A vendor named "${name}" already exists.`)
    }
    throw err
  }
}

export async function adminUpdateVendor(
  id: string,
  input: AdminUpdateVendorInput,
): Promise<SafeResult<TenantRef>> {
  return toSafeResult("adminUpdateVendor", { vendorId: id }, async () => {
    const session = await requireAdmin()
    const data = adminUpdateVendorSchema.parse(input)

    const before = await prisma.vendor.findUnique({
      where: { id },
      select: { name: true, code: true, displayName: true, division: true, contactName: true, contactEmail: true, contactPhone: true, website: true, address: true, status: true, tier: true },
    })
    if (!before) throw new Error("Vendor not found")

    const vendor = await withVendorNameClash(data.name, () =>
      prisma.vendor.update({ where: { id }, data }),
    )

    await logAudit({
      userId: session.user.id,
      action: "vendor.updated",
      entityType: "vendor",
      entityId: id,
      metadata: { name: vendor.name, changes: diffFields(before, data) },
    })

    return { id: vendor.id, name: vendor.name }
  })
}

export async function adminDeleteVendor(
  input: AdminDeleteTenantInput,
): Promise<SafeResult<DeletedTenant>> {
  return toSafeResult("adminDeleteVendor", { vendorId: input?.id }, async () => {
    const session = await requireAdmin()
    const { id, confirmName } = adminDeleteTenantSchema.parse(input)

    const target = await prisma.vendor.findUnique({
      where: { id },
      select: { name: true, organizationId: true },
    })
    if (!target) throw new Error("Vendor not found")
    if (!confirmsTenantName(target.name, confirmName)) {
      throw new Error(
        `Deletion not confirmed: type the vendor name "${target.name}" exactly to delete it.`,
      )
    }
    const billingBlocker = await tenantBillingBlocker("vendor", target.name, target.organizationId)
    if (billingBlocker) throw new Error(billingBlocker)

    const removed = await prisma.$transaction(
      async (tx) => {
        const vendor = await tx.vendor.findUnique({
          where: { id },
          select: {
            name: true,
            organizationId: true,
            _count: { select: relationCountSelect(VENDOR_RELATION_POLICY) },
          },
        })
        if (!vendor) throw new Error("Vendor not found")
        if (!confirmsTenantName(vendor.name, confirmName)) {
          throw new Error(
            `Deletion not confirmed: type the vendor name "${vendor.name}" exactly to delete it.`,
          )
        }

        const memberCount = vendor.organizationId
          ? await tx.member.count({ where: activeMemberWhere(vendor.organizationId) })
          : 0
        const blockers = [
          ...describeDeleteBlockers(VENDOR_RELATION_POLICY, vendor._count, memberCount),
          ...(await describeScalarReferenceBlockers(tx, VENDOR_SCALAR_REFERENCES, id)),
        ]
        if (blockers.length > 0) {
          throw new Error(deleteBlockedMessage("vendor", vendor.name, blockers))
        }

        await tx.vendorAlias.deleteMany({ where: { vendorId: id } })
        await tx.vendorRenewalStageOverride.deleteMany({ where: { vendorId: id } })
        await tx.vendor.delete({ where: { id } })

        let invitationsRemoved = 0
        let deactivatedMembersUnlinked = 0
        if (vendor.organizationId) {
          const orgId = vendor.organizationId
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
          name: vendor.name,
          organizationId: vendor.organizationId,
          invitationsRemoved,
          deactivatedMembersUnlinked,
        }
      },
      { isolationLevel: "Serializable" },
    )

    await logAudit({
      userId: session.user.id,
      action: "vendor.deleted",
      entityType: "vendor",
      entityId: id,
      metadata: removed,
    })

    return { id }
  })
}

export interface TenantOption {
  id: string
  name: string
  canHaveUsers: boolean
}

export async function adminGetVendorOptions(): Promise<TenantOption[]> {
  await requireAdmin()
  const vendors = await prisma.vendor.findMany({
    select: { id: true, name: true, organizationId: true },
    orderBy: { name: "asc" },
  })
  return vendors.map((v) => ({
    id: v.id,
    name: v.name,
    canHaveUsers: v.organizationId !== null,
  }))
}

export interface AdminVendorCogRematchResult extends VendorCogMatchSummary {
  staleBefore: number
}

export async function adminRematchVendorCog(
  vendorId: string,
): Promise<SafeResult<AdminVendorCogRematchResult>> {
  return toSafeResult("adminRematchVendorCog", { vendorId }, async () => {
    const session = await requireAdmin()
    const vendor = await prisma.vendor.findUnique({
      where: { id: vendorId },
      select: { id: true, name: true },
    })
    if (!vendor) throw new Error("Vendor not found")

    const matchedRows = await prisma.vendorCogRecord.findMany({
      where: { vendorId: vendor.id, contractId: { not: null } },
      select: { contractId: true },
      distinct: ["contractId"],
    })
    const matchedContractIds = matchedRows
      .map((r) => r.contractId)
      .filter((id): id is string => id !== null)
    const liveContracts = matchedContractIds.length
      ? await prisma.contract.findMany({
          where: { id: { in: matchedContractIds } },
          select: { id: true },
        })
      : []
    const liveIds = new Set(liveContracts.map((c) => c.id))
    const deletedContractIds = matchedContractIds.filter((id) => !liveIds.has(id))
    const staleBefore = deletedContractIds.length
      ? await prisma.vendorCogRecord.count({
          where: { vendorId: vendor.id, contractId: { in: deletedContractIds } },
        })
      : 0

    const summary = await recomputeVendorCogPerDivision(vendor.id)

    await logAudit({
      userId: session.user.id,
      action: "vendor_cog.rematched",
      entityType: "vendor",
      entityId: vendor.id,
      metadata: {
        vendorName: vendor.name,
        rowsOnDeletedContractsBefore: staleBefore,
        deletedContractIds,
        total: summary.total,
        updated: summary.updated,
        onContract: summary.onContract,
        priceVariance: summary.priceVariance,
        offContract: summary.offContract,
      },
    })
    await invalidateVendorAnalytics(vendor.id)
    return serialize({ ...summary, staleBefore })
  })
}
