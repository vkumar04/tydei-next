"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import type { AdminCreateVendorInput, AdminUpdateVendorInput } from "@/lib/validators/admin"
import { serialize } from "@/lib/serialize"

export interface AdminVendorRow {
  id: string
  name: string
  code: string | null
  contactName: string | null
  contactEmail: string | null
  status: string
  tier: string
  contractCount: number
  repCount: number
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
  repTotal: number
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
    ? { ...baseWhere, name: { contains: search, mode: "insensitive" } }
    : baseWhere

  const [statusGroups, searchMatchTotal, repTotal, contractTotal] =
    await Promise.all([
      prisma.vendor.groupBy({
        by: ["status"],
        _count: { _all: true, organizationId: true },
        where: baseWhere,
      }),
      search ? prisma.vendor.count({ where }) : undefined,
      prisma.vendorDivision.count({ where: { vendor: { is: baseWhere } } }),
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
    include: { _count: { select: { contracts: true, divisions: true } } },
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
      repCount: v._count.divisions,
      createdAt: v.createdAt.toISOString(),
    })),
    total,
    catalogTotal,
    onboardedTotal,
    repTotal,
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

export async function adminCreateVendor(input: AdminCreateVendorInput) {
  const session = await requireAdmin()

  const vendor = await prisma.$transaction(async (tx) => {
    const organizationId = await provisionOrganization(tx, input.name)
    return tx.vendor.create({ data: { ...input, organizationId } })
  })

  await logAudit({
    userId: session.user.id,
    action: "vendor.created",
    entityType: "vendor",
    entityId: vendor.id,
    metadata: { name: vendor.name },
  })

  return serialize(vendor)
}

export async function adminUpdateVendor(id: string, input: AdminUpdateVendorInput) {
  await requireAdmin()

  const vendor = await prisma.vendor.update({ where: { id }, data: input })
  return serialize(vendor)
}

export async function adminDeleteVendor(id: string) {
  const session = await requireAdmin()

  const [contracts, cogRecords, invoices, pos] = await Promise.all([
    prisma.contract.count({ where: { vendorId: id } }),
    prisma.cOGRecord.count({ where: { vendorId: id } }),
    prisma.invoice.count({ where: { vendorId: id } }),
    prisma.purchaseOrder.count({ where: { vendorId: id } }),
  ])

  const blocking = [
    contracts && `${contracts} contract(s)`,
    cogRecords && `${cogRecords} COG record(s)`,
    invoices && `${invoices} invoice(s)`,
    pos && `${pos} purchase order(s)`,
  ].filter(Boolean) as string[]

  if (blocking.length > 0) {
    throw new Error(
      `This vendor still has ${blocking.join(", ")}. Deleting it would ` +
        `orphan or destroy that data. Move or remove it first.`,
    )
  }

  const target = await prisma.vendor.findUnique({
    where: { id },
    select: { name: true },
  })

  await prisma.vendor.delete({ where: { id } })

  await logAudit({
    userId: session.user.id,
    action: "vendor.deleted",
    entityType: "vendor",
    entityId: id,
    metadata: { name: target?.name },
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
