"use server"

import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import type { AdminCreateFacilityInput, AdminUpdateFacilityInput } from "@/lib/validators/admin"
import { serialize } from "@/lib/serialize"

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
    ? { ...baseWhere, name: { contains: search, mode: "insensitive" } }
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

export async function adminCreateFacility(input: AdminCreateFacilityInput) {
  const session = await requireAdmin()

  const facility = await prisma.$transaction(async (tx) => {
    const organizationId = await provisionOrganization(tx, input.name)
    return tx.facility.create({ data: { ...input, organizationId } })
  })

  await logAudit({
    userId: session.user.id,
    action: "facility.created",
    entityType: "facility",
    entityId: facility.id,
    metadata: { name: facility.name },
  })

  return serialize(facility)
}

export async function adminUpdateFacility(id: string, input: AdminUpdateFacilityInput) {
  await requireAdmin()

  const facility = await prisma.facility.update({ where: { id }, data: input })
  return serialize(facility)
}

export async function adminDeleteFacility(id: string) {
  const session = await requireAdmin()

  const [contracts, cogRecords, cases, invoices] = await Promise.all([
    prisma.contract.count({ where: { facilityId: id } }),
    prisma.cOGRecord.count({ where: { facilityId: id } }),
    prisma.case.count({ where: { facilityId: id } }),
    prisma.invoice.count({ where: { facilityId: id } }),
  ])

  const blocking = [
    contracts && `${contracts} contract(s)`,
    cogRecords && `${cogRecords} COG record(s)`,
    cases && `${cases} case(s)`,
    invoices && `${invoices} invoice(s)`,
  ].filter(Boolean) as string[]

  if (blocking.length > 0) {
    throw new Error(
      `This facility still has ${blocking.join(", ")}. Deleting it would ` +
        `orphan or destroy that data. Move or remove it first.`,
    )
  }

  const target = await prisma.facility.findUnique({
    where: { id },
    select: { name: true },
  })

  await prisma.facility.delete({ where: { id } })

  await logAudit({
    userId: session.user.id,
    action: "facility.deleted",
    entityType: "facility",
    entityId: id,
    metadata: { name: target?.name },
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
