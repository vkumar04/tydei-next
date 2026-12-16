"use server"

import { prisma } from "@/lib/db"
import { requireAdmin } from "@/lib/actions/auth"
import { serialize } from "@/lib/serialize"
import { humanizeActionError, toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { categoryAdminWhere } from "@/lib/categories/category-scope"
import {
  GlobalCategoryClashError,
  createScopedCategory,
  deleteScopedCategory,
  mergeCategoryIntoTx,
  promoteCategoryToGlobalTx,
  updateScopedCategory,
  type CategoryWriteResult,
  type CreateCategoryInput,
  type MergeCategoryResult,
  type UpdateCategoryInput,
} from "@/lib/categories/category-writes"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"

export interface AdminCategoryRow {
  id: string
  name: string
  description: string | null
  facilityId: string | null
  facilityName: string | null
  contractCount: number
  createdAt: string
}

export async function adminListCategories(): Promise<AdminCategoryRow[]> {
  await requireAdmin()
  const rows = await prisma.productCategory.findMany({
    where: categoryAdminWhere(),
    select: {
      id: true,
      name: true,
      description: true,
      facilityId: true,
      createdAt: true,
      facility: { select: { name: true } },
      contracts: { select: { id: true } },
      contractCategories: { select: { contractId: true } },
    },
    orderBy: [{ facilityId: { sort: "asc", nulls: "first" } }, { name: "asc" }],
  })
  return serialize(
    rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      facilityId: r.facilityId,
      facilityName: r.facility?.name ?? null,
      contractCount: new Set([
        ...r.contracts.map((c) => c.id),
        ...r.contractCategories.map((c) => c.contractId),
      ]).size,
      createdAt: r.createdAt.toISOString(),
    })),
  )
}

function revalidateCategorySurfaces() {
  revalidatePath("/admin/categories")
  revalidatePath("/dashboard/settings")
}

export async function adminCreateCategory(
  input: CreateCategoryInput,
): Promise<SafeResult<CategoryWriteResult>> {
  return toSafeResult("adminCreateCategory", { name: input.name }, async () => {
    await requireAdmin()
    const result = await createScopedCategory(prisma, { kind: "admin" }, input)
    revalidateCategorySurfaces()
    return result
  })
}

export async function adminUpdateCategory(
  id: string,
  input: UpdateCategoryInput,
): Promise<SafeResult<CategoryWriteResult>> {
  return toSafeResult("adminUpdateCategory", { categoryId: id }, async () => {
    await requireAdmin()
    const result = await prisma.$transaction((tx) =>
      updateScopedCategory(tx, { kind: "admin" }, id, input),
    )
    revalidateCategorySurfaces()
    return result
  })
}

export async function adminDeleteCategory(id: string): Promise<SafeResult<{ id: string }>> {
  return toSafeResult("adminDeleteCategory", { categoryId: id }, async () => {
    await requireAdmin()
    await prisma.$transaction((tx) => deleteScopedCategory(tx, { kind: "admin" }, id))
    revalidateCategorySurfaces()
    return { id }
  })
}

export async function promoteCategoryToGlobal(
  id: string,
): Promise<SafeResult<CategoryWriteResult>> {
  try {
    await requireAdmin()
    const result = await prisma.$transaction((tx) => promoteCategoryToGlobalTx(tx, id))
    revalidateCategorySurfaces()
    return { ok: true, data: result }
  } catch (err) {
    unstable_rethrow(err)
    console.error("[promoteCategoryToGlobal]", err, { categoryId: id })
    if (err instanceof GlobalCategoryClashError) {
      return { ok: false, error: err.message, code: `GLOBAL_EXISTS:${err.globalId}` }
    }
    return { ok: false, error: humanizeActionError(err, "promoteCategoryToGlobal") }
  }
}

export async function mergeCategoryIntoGlobal(
  sourceId: string,
  targetId: string,
): Promise<SafeResult<MergeCategoryResult>> {
  return toSafeResult("mergeCategoryIntoGlobal", { sourceId, targetId }, async () => {
    await requireAdmin()
    const result = await prisma.$transaction((tx) =>
      mergeCategoryIntoTx(tx, sourceId, targetId),
    )
    revalidateCategorySurfaces()
    revalidatePath("/dashboard/contracts")
    return result
  })
}
