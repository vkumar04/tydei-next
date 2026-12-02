"use server"

import { prisma } from "@/lib/db"
import { requireAdmin, requireAuth, requireFacility } from "@/lib/actions/auth"
import { getPrincipal } from "@/lib/auth/principal"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import type { ProductCategory } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import {
  categoryMappingScopeWhere,
  loadConfirmedCategoryMap,
  removeInverseCategoryMapping,
  upsertConfirmedCategoryMapping,
} from "@/lib/categories/resolve"
import { mappedCategoryUniverse } from "@/lib/contracts/mapped-category-universe"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"

export interface CategoryNode extends ProductCategory {
  children: CategoryNode[]
}

export async function getCategories(opts?: { includeSuperseded?: boolean }) {
  await requireAuth()

  const categories = await prisma.productCategory.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  })
  if (opts?.includeSuperseded) {
    return serialize(categories)
  }
  const principal = await getPrincipal()
  const scopeFacilityId =
    principal?.role === "facility" ? (principal.facility?.id ?? null) : null
  const confirmedMap = await loadConfirmedCategoryMap(scopeFacilityId)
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

export async function getMappedCategoryUniverse(): Promise<string[]> {
  const { facility } = await requireFacility()
  return mappedCategoryUniverse(facility.id)
}

export async function getCategoryTree(): Promise<CategoryNode[]> {
  await requireFacility()

  const categories = await prisma.productCategory.findMany({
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

export async function createCategory(input: {
  name: string
  description?: string
  parentId?: string
}) {
  await requireFacility()
  await requireCanMutate()

  const category = await prisma.productCategory.create({
    data: {
      name: input.name,
      description: input.description,
      parentId: input.parentId,
    },
  })
  return serialize(category)
}

export async function updateCategory(
  id: string,
  input: { name?: string; description?: string; parentId?: string | null }
) {
  await requireAdmin()

  const category = await prisma.productCategory.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.parentId !== undefined && { parentId: input.parentId }),
    },
  })
  return serialize(category)
}

export async function deleteCategory(id: string) {
  await requireAdmin()

  await prisma.$transaction(async (tx) => {
    await tx.productCategory.updateMany({
      where: { parentId: id },
      data: { parentId: null },
    })
    await tx.productCategory.delete({ where: { id } })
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
