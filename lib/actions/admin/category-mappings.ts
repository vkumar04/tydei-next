"use server"

import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { logAudit } from "@/lib/audit"
import { serialize } from "@/lib/serialize"
import { upsertConfirmedCategoryMapping } from "@/lib/categories/resolve"

export async function adminListGlobalCategoryMappings() {
  await requireAdmin()
  const rows = await prisma.categoryMapping.findMany({
    where: { facilityId: null },
    orderBy: { cogCategory: "asc" },
  })
  return serialize(rows)
}

export async function adminUpsertGlobalCategoryMapping(input: {
  cogCategory: string
  contractCategory: string
}): Promise<void> {
  const session = await requireAdmin()
  const from = input.cogCategory.trim()
  const to = input.contractCategory.trim()
  if (!from || !to) throw new Error("Both categories are required")
  if (from.toLowerCase() === to.toLowerCase()) {
    throw new Error("A category cannot be mapped to itself")
  }
  await prisma.$transaction((tx) =>
    upsertConfirmedCategoryMapping(tx, { facilityId: null, from, to }),
  )
  await logAudit({
    userId: session.user.id,
    action: "category_mapping.global_upserted",
    entityType: "categoryMapping",
    metadata: { cogCategory: from, contractCategory: to },
  })
}

export async function adminDeleteGlobalCategoryMapping(id: string): Promise<void> {
  const session = await requireAdmin()
  const res = await prisma.categoryMapping.deleteMany({
    where: { id, facilityId: null },
  })
  if (res.count === 0) throw new Error("Global category mapping not found")
  await logAudit({
    userId: session.user.id,
    action: "category_mapping.global_deleted",
    entityType: "categoryMapping",
    entityId: id,
  })
}
