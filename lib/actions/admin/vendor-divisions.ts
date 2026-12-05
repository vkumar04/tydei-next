"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { divisionInputSchema } from "@/lib/validators/divisions"
import { assertDivisionsDeletable } from "@/lib/divisions/delete-guard"

export interface AdminVendorDivisionRow {
  id: string
  name: string
  code: string
  categories: string[]
  isDefault: boolean
  memberCount: number
  contractCount: number
  submissionCount: number
}

interface DivisionRef {
  id: string
  name: string
  code: string
}

const idSchema = z.string().trim().min(1).max(100)

const createSchema = divisionInputSchema.extend({
  vendorId: idSchema,
  name: z.string().trim().min(1, "Division name is required").max(100),
  code: z.string().trim().min(1, "Division code is required").max(50),
})

const renameSchema = z.object({
  vendorId: idSchema,
  divisionId: idSchema,
  name: z.string().trim().min(1, "Division name is required").max(100),
})

const deleteSchema = z.object({ vendorId: idSchema, divisionId: idSchema })

function duplicateCodeError(err: unknown, code: string): unknown {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return new Error(`A division with code "${code}" already exists for this vendor.`)
  }
  return err
}

async function loadVendorRow(vendorId: string): Promise<{ id: string; name: string }> {
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { id: true, name: true },
  })
  if (!vendor) throw new Error("Vendor not found")
  return vendor
}

export async function adminListVendorDivisions(
  vendorId: string,
): Promise<AdminVendorDivisionRow[]> {
  await requireAdmin()
  const id = idSchema.parse(vendorId)
  const rows = await prisma.vendorDivision.findMany({
    where: { vendorId: id },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      categories: true,
      isDefault: true,
      _count: { select: { members: true, contracts: true, pendingContracts: true } },
    },
  })
  return serialize(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      categories: r.categories,
      isDefault: r.isDefault,
      memberCount: r._count.members,
      contractCount: r._count.contracts,
      submissionCount: r._count.pendingContracts,
    })),
  )
}

export async function adminCreateVendorDivision(input: {
  vendorId: string
  name: string
  code: string
  categories?: string[]
}): Promise<SafeResult<DivisionRef>> {
  return toSafeResult("adminCreateVendorDivision", { vendorId: input?.vendorId }, async () => {
    const session = await requireAdmin()
    const parsed = createSchema.parse(input)
    const vendor = await loadVendorRow(parsed.vendorId)
    const { name, code } = parsed
    let created: DivisionRef
    try {
      created = await prisma.vendorDivision.create({
        data: { vendorId: vendor.id, name, code, categories: parsed.categories ?? [] },
        select: { id: true, name: true, code: true },
      })
    } catch (err) {
      throw duplicateCodeError(err, code)
    }
    await logAudit({
      userId: session.user.id,
      action: "vendor_division.created",
      entityType: "vendor_division",
      entityId: created.id,
      metadata: { source: "admin", vendorId: vendor.id, name: created.name, code: created.code },
    })
    return created
  })
}

export async function adminRenameVendorDivision(input: {
  vendorId: string
  divisionId: string
  name: string
}): Promise<SafeResult<DivisionRef>> {
  return toSafeResult(
    "adminRenameVendorDivision",
    { vendorId: input?.vendorId, divisionId: input?.divisionId },
    async () => {
      const session = await requireAdmin()
      const { vendorId, divisionId, name } = renameSchema.parse(input)
      const before = await prisma.vendorDivision.findFirst({
        where: { id: divisionId, vendorId },
        select: { name: true },
      })
      if (!before) throw new Error("Division not found")
      const updated = await prisma.vendorDivision.update({
        where: { id: divisionId, vendorId },
        data: { name },
        select: { id: true, name: true, code: true },
      })
      await logAudit({
        userId: session.user.id,
        action: "vendor_division.renamed",
        entityType: "vendor_division",
        entityId: divisionId,
        metadata: {
          source: "admin",
          vendorId,
          changes: { name: { from: before.name, to: updated.name } },
        },
      })
      return updated
    },
  )
}

export async function adminDeleteVendorDivision(input: {
  vendorId: string
  divisionId: string
}): Promise<SafeResult<DivisionRef>> {
  return toSafeResult(
    "adminDeleteVendorDivision",
    { vendorId: input?.vendorId, divisionId: input?.divisionId },
    async () => {
      const session = await requireAdmin()
      const { vendorId, divisionId } = deleteSchema.parse(input)
      const removed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM vendor_division WHERE id = ${divisionId} AND "vendorId" = ${vendorId} FOR UPDATE`
        const division = await tx.vendorDivision.findFirst({
          where: { id: divisionId, vendorId },
          select: { id: true, name: true, code: true },
        })
        if (!division) throw new Error("Division not found")
        await assertDivisionsDeletable(tx, vendorId, [divisionId])
        await tx.vendorDivision.deleteMany({ where: { id: divisionId, vendorId } })
        return division
      })
      await logAudit({
        userId: session.user.id,
        action: "vendor_division.deleted",
        entityType: "vendor_division",
        entityId: divisionId,
        metadata: { source: "admin", vendorId, name: removed.name, code: removed.code },
      })
      return removed
    },
  )
}
