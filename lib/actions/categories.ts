"use server"

import { prisma } from "@/lib/db"
import { requireAuth, requireFacility } from "@/lib/actions/auth"
import { getPrincipal } from "@/lib/auth/principal"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { ProductCategory } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import {
  categoryMappingScopeWhere,
  resolveCategoryName,
  loadConfirmedCategoryMap,
  removeInverseCategoryMapping,
  upsertConfirmedCategoryMapping,
} from "@/lib/categories/resolve"
import { mappedCategoryUniverse } from "@/lib/contracts/mapped-category-universe"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import { categoryVisibleWhere, preferOwnCategories } from "@/lib/categories/category-scope"
import { resolveScopeLabel } from "@/lib/ai/extracted-terms"
import {
  createScopedCategory,
  deleteScopedCategory,
  updateScopedCategory,
  type CategoryWriteResult,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from "@/lib/categories/category-writes"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { revalidatePath } from "next/cache"

export interface CategoryNode extends ProductCategory {
  children: CategoryNode[]
}

export interface CategoryOption {
  id: string
  name: string
  isGlobal: boolean
}

async function viewerFacilityId(): Promise<string | null> {
  const principal = await getPrincipal()
  return principal?.role === "facility" ? (principal.facility?.id ?? null) : null
}

export async function getCategories(opts?: {
  includeSuperseded?: boolean
}): Promise<CategoryOption[]> {
  await requireAuth()
  const facilityId = await viewerFacilityId()

  const rows = await prisma.productCategory.findMany({
    where: categoryVisibleWhere(facilityId),
    select: { id: true, name: true, facilityId: true },
    orderBy: { name: "asc" },
  })
  const categories = rows.map((r) => ({
    id: r.id,
    name: r.name,
    isGlobal: r.facilityId === null,
  }))
  if (opts?.includeSuperseded) {
    return serialize(categories)
  }
  const confirmedMap = await loadConfirmedCategoryMap(facilityId)
  const normKey = normalizeCategoryKey
  const presentNames = new Set(categories.map((c) => normKey(c.name)))
  const superseded = new Set(
    [...confirmedMap.entries()]
      .filter(([, target]) => presentNames.has(normKey(target)))
      .map(([source]) => source),
  )
  return serialize(
    categories.filter((c) => !superseded.has(normKey(c.name))),
  )
}

export async function resolveExtractedScopeCategories(
  labels: string[],
  options: { vendorName?: string | null } = {},
): Promise<Record<string, { id: string; name: string }[]>> {
  const { facility } = await requireFacility()
  const vendorName =
    typeof options?.vendorName === "string" ? options.vendorName.slice(0, 200) : null
  const unique = Array.from(new Set(labels.map((l) => l.trim()).filter(Boolean))).slice(0, 50)
  if (unique.length === 0) return {}
  const visible = preferOwnCategories(
    await prisma.productCategory.findMany({
      where: categoryVisibleWhere(facility.id),
      select: { id: true, name: true, facilityId: true },
      orderBy: { createdAt: "asc" },
    }),
    facility.id,
  )
  const idByKey = new Map<string, { id: string; name: string }>()
  for (const c of visible) {
    const key = normalizeCategoryKey(c.name)
    if (!idByKey.has(key)) idByKey.set(key, { id: c.id, name: c.name })
  }
  const out: Record<string, { id: string; name: string }[]> = {}
  for (const label of unique) {
    const hits = await resolveScopeLabel(
      label,
      async (candidate) => {
        const resolved = await resolveCategoryName(candidate, { facilityId: facility.id })
        return resolved ? idByKey.get(normalizeCategoryKey(resolved)) : undefined
      },
      { vendorName },
    )
    out[label] = [...new Map(hits.map((hit) => [hit.id, hit])).values()]
  }
  return serialize(out)
}

export async function getMappedCategoryUniverse(): Promise<string[]> {
  const { facility } = await requireFacility()
  return mappedCategoryUniverse(facility.id)
}

export async function getCategoryTree(): Promise<CategoryNode[]> {
  const { facility } = await requireFacility()

  const categories = await prisma.productCategory.findMany({
    where: categoryVisibleWhere(facility.id),
    orderBy: { name: "asc" },
  })

  const categoryMap = new Map<string, CategoryNode>()
  const roots: CategoryNode[] = []

  for (const cat of categories) {
    categoryMap.set(cat.id, { ...cat, children: [] })
  }

  for (const cat of categories) {
    const node = categoryMap.get(cat.id)!
    if (cat.parentId) {
      const parent = categoryMap.get(cat.parentId)
      if (parent) {
        parent.children.push(node)
      } else {
        roots.push(node)
      }
    } else {
      roots.push(node)
    }
  }

  return serialize(roots)
}

export async function createCategory(
  input: CreateCategoryInput,
): Promise<SafeResult<CategoryWriteResult>> {
  const ctx: { facilityId: string | null } = { facilityId: null }
  return toSafeResult("createCategory", ctx, async () => {
    const { facility } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    const result = await createScopedCategory(
      prisma,
      { kind: "facility", facilityId: facility.id },
      input,
    )
    revalidatePath("/dashboard/settings")
    return result
  })
}

export async function updateCategory(
  id: string,
  input: UpdateCategoryInput,
): Promise<SafeResult<CategoryWriteResult>> {
  const ctx: { categoryId: string; facilityId: string | null } = { categoryId: id, facilityId: null }
  return toSafeResult("updateCategory", ctx, async () => {
    const { facility } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    const result = await prisma.$transaction((tx) =>
      updateScopedCategory(tx, { kind: "facility", facilityId: facility.id }, id, input),
    )
    revalidatePath("/dashboard/settings")
    return result
  })
}

export async function deleteCategory(id: string): Promise<SafeResult<{ id: string }>> {
  const ctx: { categoryId: string; facilityId: string | null } = { categoryId: id, facilityId: null }
  return toSafeResult("deleteCategory", ctx, async () => {
    const { facility } = await requireFacility()
    ctx.facilityId = facility.id
    await requireCanMutate()
    await prisma.$transaction((tx) =>
      deleteScopedCategory(tx, { kind: "facility", facilityId: facility.id }, id),
    )
    revalidatePath("/dashboard/settings")
    return { id }
  })
}

export async function getCategoryMappings() {
  const { facility } = await requireFacility()

  const mappings = await prisma.categoryMapping.findMany({
    where: categoryMappingScopeWhere(facility.id),
    orderBy: { createdAt: "desc" },
  })
  return serialize(
    mappings.map((m) => ({ ...m, isGlobal: m.facilityId === null })),
  )
}

export async function confirmCategoryMapping(
  id: string,
  contractCategory: string
) {
  const { facility } = await requireFacility()
  await requireCanMutate()

  await prisma.$transaction(async (tx) => {
    const row = await tx.categoryMapping.findFirst({
      where: { id, OR: [{ facilityId: facility.id }, { facilityId: null }] },
      select: { id: true, cogCategory: true, facilityId: true },
    })
    if (!row) throw new Error("Category mapping not found")
    if (row.facilityId === null) {
      await upsertConfirmedCategoryMapping(tx, {
        facilityId: facility.id,
        from: row.cogCategory,
        to: contractCategory,
      })
      return
    }
    await tx.categoryMapping.update({
      where: { id: row.id, facilityId: facility.id },
      data: { contractCategory, isConfirmed: true },
    })
    await removeInverseCategoryMapping(row.cogCategory, contractCategory, facility.id, tx)
  })
}
