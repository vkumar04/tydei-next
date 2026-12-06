"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { upsertConfirmedCategoryMapping } from "@/lib/categories/resolve"

export interface AdminGlobalCategoryMappingRow {
  id: string
  cogCategory: string
  contractCategory: string | null
  createdAt: string
}

const categoryName = z.string().trim().min(1, "Both categories are required").max(200)

const upsertInputSchema = z.object({
  cogCategory: categoryName,
  contractCategory: categoryName,
})

export async function adminListGlobalCategoryMappings(): Promise<AdminGlobalCategoryMappingRow[]> {
  await requireAdmin()
  const rows = await prisma.categoryMapping.findMany({
    where: { facilityId: null },
    orderBy: { cogCategory: "asc" },
    select: { id: true, cogCategory: true, contractCategory: true, createdAt: true },
  })
  return serialize(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })))
}

export async function adminUpsertGlobalCategoryMapping(input: {
  cogCategory: string
  contractCategory: string
}): Promise<SafeResult<{ cogCategory: string; contractCategory: string }>> {
  return toSafeResult("adminUpsertGlobalCategoryMapping", {}, async () => {
    const session = await requireAdmin()
    const { cogCategory: from, contractCategory: to } = upsertInputSchema.parse(input)
    if (from.toLowerCase() === to.toLowerCase()) {
      throw new Error("A category cannot be mapped to itself")
    }
    const mappingId = await prisma.$transaction((tx) =>
      upsertConfirmedCategoryMapping(tx, { facilityId: null, from, to }),
    )
    await logAudit({
      userId: session.user.id,
      action: "category_mapping.global_upserted",
      entityType: "categoryMapping",
      entityId: mappingId,
      metadata: { cogCategory: from, contractCategory: to },
    })
    return { cogCategory: from, contractCategory: to }
  })
}

export async function adminDeleteGlobalCategoryMapping(
  id: string,
): Promise<SafeResult<{ id: string }>> {
  return toSafeResult("adminDeleteGlobalCategoryMapping", { categoryMappingId: id }, async () => {
    const session = await requireAdmin()
    const mappingId = z.string().trim().min(1).max(100).parse(id)
    const existing = await prisma.categoryMapping.findFirst({
      where: { id: mappingId, facilityId: null },
      select: { cogCategory: true, contractCategory: true },
    })
    if (!existing) throw new Error("Global category mapping not found")
    const res = await prisma.categoryMapping.deleteMany({
      where: { id: mappingId, facilityId: null },
    })
    if (res.count === 0) throw new Error("Global category mapping not found")
    await logAudit({
      userId: session.user.id,
      action: "category_mapping.global_deleted",
      entityType: "categoryMapping",
      entityId: mappingId,
      metadata: { cogCategory: existing.cogCategory, contractCategory: existing.contractCategory },
    })
    return { id: mappingId }
  })
}
