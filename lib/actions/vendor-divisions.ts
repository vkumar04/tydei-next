"use server"

import { z } from "zod"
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

// ─── Types ───────────────────────────────────────────────────────

export interface VendorDivisionRow {
  id: string
  name: string
  code: string
  categories: string[]
}

// ─── Validators ──────────────────────────────────────────────────

const setVendorDivisionsSchema = z.array(divisionInputSchema)

const setContractVendorDivisionSchema = z.object({
  contractId: z.string().min(1),
  vendorDivisionId: z.string().min(1).nullable(),
})

// ─── Actions ─────────────────────────────────────────────────────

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

export async function setVendorDivisions(
  divisions: { name: string; code: string; categories?: string[] }[],
): Promise<void> {
  let vendorId: string | undefined
  try {
    const { vendor } = await requireVendor()
    vendorId = vendor.id
    await requireCan("settings.manage")

    const parsed = setVendorDivisionsSchema.parse(divisions)

    const keepCodes = parsed.map((d) => d.code)
    await prisma.$transaction(async (tx) => {
      await tx.vendorDivision.deleteMany({
        where: { vendorId: vendor.id, code: { notIn: keepCodes } },
      })
      for (const d of parsed) {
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

    if (parsed.vendorDivisionId !== null) {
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
