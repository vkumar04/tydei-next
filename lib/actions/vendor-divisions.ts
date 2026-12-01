"use server"

import { z } from "zod"
import { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan, requireCanMutate } from "@/lib/actions/auth-permissions"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { contractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { invalidateVendorAnalytics } from "@/lib/actions/analytics/_cache"
import { logAudit } from "@/lib/audit"
import { revalidatePath } from "next/cache"
import { serialize } from "@/lib/serialize"
import { divisionInputSchema } from "@/lib/validators/divisions"
import { assertDivisionsDeletable } from "@/lib/divisions/delete-guard"

export interface VendorDivisionRow {
  id: string
  name: string
  code: string
  categories: string[]
}

export interface AssignableVendorDivisions {
  divisions: VendorDivisionRow[]
  restricted: boolean
}

const setVendorDivisionsSchema = z
  .array(divisionInputSchema.extend({ id: z.string().min(1).optional() }))
  .superRefine((rows, ctx) => {
    const codes = new Set<string>()
    const ids = new Set<string>()
    for (const r of rows) {
      const code = r.code.trim().toLowerCase()
      if (codes.has(code)) {
        ctx.addIssue({ code: "custom", message: `Division code "${r.code}" is used more than once` })
      }
      codes.add(code)
      if (r.id) {
        if (ids.has(r.id)) ctx.addIssue({ code: "custom", message: "A division is listed more than once" })
        ids.add(r.id)
      }
    }
  })

const setContractVendorDivisionSchema = z.object({
  contractId: z.string().min(1),
  vendorDivisionId: z.string().min(1).nullable(),
})

export async function getVendorDivisions(): Promise<VendorDivisionRow[]> {
  let vendorId: string | undefined
  try {
    const { vendor } = await requireVendor()
    vendorId = vendor.id

    const divisions = await prisma.vendorDivision.findMany({
      where: { vendorId: vendor.id },
      select: { id: true, name: true, code: true, categories: true },
      orderBy: { name: "asc" },
    })

    return serialize(divisions)
  } catch (err) {
    console.error("[getVendorDivisions]", err, { vendorId })
    throw err
  }
}

export async function getAssignableVendorDivisions(): Promise<AssignableVendorDivisions> {
  let vendorId: string | undefined
  try {
    const { vendor, divisionIds } = await requireVendorDivisionScope()
    vendorId = vendor.id

    const divisions = await prisma.vendorDivision.findMany({
      where: {
        vendorId: vendor.id,
        ...(divisionIds !== undefined && { id: { in: divisionIds } }),
      },
      select: { id: true, name: true, code: true, categories: true },
      orderBy: { name: "asc" },
    })

    return serialize({ divisions, restricted: divisionIds !== undefined })
  } catch (err) {
    console.error("[getAssignableVendorDivisions]", err, { vendorId })
    throw err
  }
}

export async function setVendorDivisions(
  divisions: { id?: string; name: string; code: string; categories?: string[] }[],
): Promise<void> {
  let vendorId: string | undefined
  try {
    const { vendor } = await requireVendor()
    vendorId = vendor.id
    await requireCan("settings.manage")
    await requireCanMutate()

    const parsed = setVendorDivisionsSchema.parse(divisions)

    await prisma.$transaction(async (tx) => {
      const existing = await tx.vendorDivision.findMany({
        where: { vendorId: vendor.id },
        select: { id: true, code: true },
      })
      const existingIds = new Set(existing.map((d) => d.id))
      const keepIds = new Set<string>()
      for (const d of parsed) {
        if (!d.id) continue
        if (!existingIds.has(d.id)) throw new Error("Division not found")
        keepIds.add(d.id)
      }
      const newCodes = new Set(parsed.filter((d) => !d.id).map((d) => d.code))
      const removed = existing
        .filter((d) => !keepIds.has(d.id) && !newCodes.has(d.code))
        .map((d) => d.id)

      await assertDivisionsDeletable(tx, vendor.id, removed)
      if (removed.length > 0) {
        await tx.vendorDivision.deleteMany({
          where: { vendorId: vendor.id, id: { in: removed } },
        })
      }

      const codeById = new Map(existing.map((d) => [d.id, d.code]))
      const kept = parsed.filter((d): d is typeof d & { id: string } => Boolean(d.id))
      for (const d of kept) {
        if (codeById.get(d.id) === d.code) continue
        await tx.vendorDivision.update({
          where: { id: d.id, vendorId: vendor.id },
          data: { code: `__renaming_${d.id}` },
        })
      }
      for (const d of kept) {
        await tx.vendorDivision.update({
          where: { id: d.id, vendorId: vendor.id },
          data: { name: d.name, code: d.code, categories: d.categories ?? [] },
        })
      }
      for (const d of parsed) {
        if (d.id) continue
        await tx.vendorDivision.upsert({
          where: { vendorId_code: { vendorId: vendor.id, code: d.code } },
          update: { name: d.name, categories: d.categories ?? [] },
          create: {
            vendorId: vendor.id,
            name: d.name,
            code: d.code,
            categories: d.categories ?? [],
          },
        })
      }
    })
  } catch (err) {
    console.error("[setVendorDivisions]", err, { vendorId })
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new Error("Division codes must be unique within your organization")
    }
    throw err
  }
}

export async function setContractVendorDivision(input: {
  contractId: string
  vendorDivisionId: string | null
}): Promise<{ contractId: string; vendorDivisionId: string | null }> {
  let vendorId: string | undefined
  let contractId: string | undefined
  try {
    const { vendor, user, divisionIds } = await requireVendorDivisionScope()
    vendorId = vendor.id
    await requireCan("settings.manage")
    await requireCanMutate()

    const parsed = setContractVendorDivisionSchema.parse(input)
    contractId = parsed.contractId

    const contract = await prisma.contract.findFirst({
      where: {
        AND: [
          contractOwnershipWhereVendor(parsed.contractId, vendor.id, divisionIds),
          { vendorId: vendor.id },
        ],
      },
      select: { id: true, vendorDivisionId: true },
    })
    if (!contract) throw new Error("Contract not found")

    if (parsed.vendorDivisionId === null) {
      if (divisionIds !== undefined) {
        throw new Error(
          "Only users with access to every division can make a contract visible to all divisions",
        )
      }
    } else {
      if (divisionIds !== undefined && !divisionIds.includes(parsed.vendorDivisionId)) {
        throw new Error("You can only assign a contract to one of your own divisions")
      }
      const division = await prisma.vendorDivision.findFirst({
        where: { id: parsed.vendorDivisionId, vendorId: vendor.id },
        select: { id: true },
      })
      if (!division) throw new Error("Division not found")
    }

    await prisma.contract.update({
      where: { id: contract.id, vendorId: vendor.id },
      data: { vendorDivisionId: parsed.vendorDivisionId },
    })

    await logAudit({
      userId: user.id,
      action: "contract.division_set",
      entityType: "contract",
      entityId: contract.id,
      metadata: {
        from: contract.vendorDivisionId,
        to: parsed.vendorDivisionId,
      },
    })
    await invalidateVendorAnalytics(vendor.id)
    revalidatePath(`/vendor/contracts/${contract.id}`)
    revalidatePath("/vendor/contracts")

    return { contractId: contract.id, vendorDivisionId: parsed.vendorDivisionId }
  } catch (err) {
    console.error("[setContractVendorDivision]", err, { vendorId, contractId })
    throw err
  }
}
