import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"

type PrismaClientOrTx = typeof prisma | Prisma.TransactionClient

export function categoryVisibleWhere(
  facilityId: string | null,
): Prisma.ProductCategoryWhereInput {
  return facilityId
    ? { OR: [{ facilityId }, { facilityId: null }] }
    : { facilityId: null }
}

export function categoryAdminWhere(): Prisma.ProductCategoryWhereInput {
  return {}
}

export function preferOwnCategories<T extends { facilityId: string | null }>(
  rows: readonly T[],
  facilityId: string | null,
): T[] {
  const own = facilityId ? rows.filter((r) => r.facilityId === facilityId) : []
  const global = rows.filter((r) => r.facilityId === null)
  return [...own, ...global]
}

export async function findVisibleCategoryByName(
  client: PrismaClientOrTx,
  facilityId: string | null,
  name: string,
): Promise<{ id: string; name: string; facilityId: string | null } | null> {
  const trimmed = name.trim()
  if (!trimmed) return null
  const rows = await client.productCategory.findMany({
    where: { AND: [categoryVisibleWhere(facilityId), { name: insensitiveEquals(trimmed) }] },
    select: { id: true, name: true, facilityId: true },
    orderBy: { createdAt: "asc" },
  })
  return preferOwnCategories(rows, facilityId)[0] ?? null
}

export function findCanonicalMatch<T extends { name: string; facilityId: string | null }>(
  rows: readonly T[],
  facilityId: string | null,
  name: string,
): T | null {
  const key = canonicalizeCategoryName(name)
  if (!key) return null
  return (
    preferOwnCategories(rows, facilityId).find(
      (r) => canonicalizeCategoryName(r.name) === key,
    ) ?? null
  )
}

export class CategoryNotAssignableError extends Error {
  constructor(public readonly ids: string[]) {
    super(
      ids.length === 1
        ? "The selected product category isn't available for this contract. Pick another category and try again."
        : `${ids.length} selected product categories aren't available for this contract. Pick other categories and try again.`,
    )
    this.name = "CategoryNotAssignableError"
  }
}

export async function assertCategoryIdsAssignable(
  client: PrismaClientOrTx,
  ids: ReadonlyArray<string | null | undefined>,
  owningFacilityId: string | null,
  alreadyLinked: ReadonlyArray<string | null | undefined> = [],
): Promise<void> {
  const keep = new Set(alreadyLinked.filter((x): x is string => !!x))
  const toCheck = Array.from(
    new Set(ids.filter((x): x is string => !!x && !keep.has(x))),
  )
  if (toCheck.length === 0) return
  const rows = await client.productCategory.findMany({
    where: { AND: [{ id: { in: toCheck } }, categoryVisibleWhere(owningFacilityId)] },
    select: { id: true },
  })
  const ok = new Set(rows.map((r) => r.id))
  const bad = toCheck.filter((id) => !ok.has(id))
  if (bad.length > 0) throw new CategoryNotAssignableError(bad)
}

export async function assertNoPrivateCategoryIds(
  client: PrismaClientOrTx,
  ids: ReadonlyArray<string | null | undefined>,
): Promise<void> {
  const unique = Array.from(new Set(ids.filter((x): x is string => !!x)))
  if (unique.length === 0) return
  const rows = await client.productCategory.findMany({
    where: { id: { in: unique }, facilityId: { not: null } },
    select: { id: true },
  })
  if (rows.length > 0) throw new CategoryNotAssignableError(rows.map((r) => r.id))
}
