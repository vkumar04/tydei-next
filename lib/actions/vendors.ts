"use server"

import { prisma } from "@/lib/db"
import { requireAdmin, requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  vendorFiltersSchema,
  createVendorSchema,
  updateVendorSchema,
  VENDOR_PAGE_SIZE,
  type VendorFilters,
  type CreateVendorInput,
  type UpdateVendorInput,
} from "@/lib/validators/vendors"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { insensitiveContains, insensitiveEquals } from "@/lib/db/insensitive-equals"

export async function getVendors() {
  await requireFacility()

  const vendors = await prisma.vendor.findMany({
    where: { status: { not: "inactive" } },
    select: { id: true, name: true, displayName: true },
    orderBy: { name: "asc" },
  })
  return serialize(vendors)
}

export async function getVendorList(input: VendorFilters) {
  await requireFacility()
  const filters = vendorFiltersSchema.parse(input)

  const search = filters.search?.trim() ?? ""

  const baseConditions: Prisma.VendorWhereInput[] = []
  if (filters.status) baseConditions.push({ status: filters.status })

  const searchCondition: Prisma.VendorWhereInput | null = search
    ? {
        OR: [
          { name: insensitiveContains(search) },
          { code: insensitiveContains(search) },
          { displayName: insensitiveContains(search) },
        ],
      }
    : null

  const conditions = searchCondition
    ? [...baseConditions, searchCondition]
    : baseConditions
  const where: Prisma.VendorWhereInput =
    conditions.length > 0 ? { AND: conditions } : {}
  const searchScopeWhere: Prisma.VendorWhereInput =
    baseConditions.length > 0 ? { AND: baseConditions } : {}
  const pageSize = filters.pageSize ?? VENDOR_PAGE_SIZE

  const [total, searchScopeTotal] = await Promise.all([
    prisma.vendor.count({ where }),
    searchCondition ? prisma.vendor.count({ where: searchScopeWhere }) : undefined,
  ])
  const catalogTotal = searchScopeTotal ?? total

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(filters.page ?? 1, 1), pageCount)

  const vendors = await prisma.vendor.findMany({
    where,
    orderBy: { name: "asc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  })

  return serialize({
    vendors,
    total,
    catalogTotal,
    page,
    pageSize,
    pageCount,
    search,
  })
}

export async function getVendor(id: string) {
  await requireFacility()

  // auth-scope-scanner-skip: read-only by id on an untenanted catalog row.
  const vendor = await prisma.vendor.findUniqueOrThrow({
    where: { id },
    include: { divisions: true, childVendors: true },
  })
  return serialize(vendor)
}

export async function createVendor(input: CreateVendorInput) {
  await requireFacility()
  await requireCanMutate()
  const parsed = createVendorSchema.parse(input)
  const data = {
    ...parsed,
    name: parsed.name.trim(),
    displayName: parsed.displayName?.trim() || undefined,
  }

  const candidates = [
    ...new Set(
      [data.name, data.displayName].filter((v): v is string => Boolean(v)),
    ),
  ]
  const collisions: Prisma.VendorWhereInput[] = candidates.flatMap((value) => [
    { name: insensitiveEquals(value) },
    { displayName: insensitiveEquals(value) },
  ])
  const existing = await prisma.vendor.findFirst({
    where: { OR: collisions },
    select: { id: true, name: true, displayName: true, status: true },
  })
  if (existing) {
    throw new Error(
      `A vendor named "${existing.name}"${
        existing.displayName ? ` (display name "${existing.displayName}")` : ""
      } already exists${
        existing.status === "inactive" ? " (currently inactive)" : ""
      } — search for it in the vendor list instead of adding a duplicate.`,
    )
  }

  const vendor = await prisma.vendor.create({
    data: {
      name: data.name,
      code: data.code,
      displayName: data.displayName,
      division: data.division,
      contactName: data.contactName,
      contactEmail: data.contactEmail || null,
      contactPhone: data.contactPhone,
      website: data.website || null,
      address: data.address,
      tier: data.tier,
    },
  })
  return serialize(vendor)
}

export async function updateVendor(id: string, input: UpdateVendorInput) {
  await requireAdmin()
  const data = updateVendorSchema.parse(input)

  const vendor = await prisma.vendor.update({
    where: { id },
    data: {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.code !== undefined && { code: data.code }),
      ...(data.displayName !== undefined && { displayName: data.displayName }),
      ...(data.division !== undefined && { division: data.division }),
      ...(data.contactName !== undefined && { contactName: data.contactName }),
      ...(data.contactEmail !== undefined && {
        contactEmail: data.contactEmail || null,
      }),
      ...(data.contactPhone !== undefined && {
        contactPhone: data.contactPhone,
      }),
      ...(data.website !== undefined && { website: data.website || null }),
      ...(data.address !== undefined && { address: data.address }),
      ...(data.tier !== undefined && { tier: data.tier }),
    },
  })
  return serialize(vendor)
}

export async function deactivateVendor(id: string) {
  await requireAdmin()

  await prisma.vendor.update({
    where: { id },
    data: { status: "inactive" },
  })
}
