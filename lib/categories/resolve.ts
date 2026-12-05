import type { Prisma } from "@/lib/generated/prisma/client"
import { prisma } from "@/lib/db"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import { categoryVisibleWhere, preferOwnCategories } from "@/lib/categories/category-scope"

type CategoryRow = { id: string; name: string; facilityId?: string | null }

type PrismaClientOrTx = typeof prisma | Prisma.TransactionClient

export { normalizeCategoryKey }

const normalize = normalizeCategoryKey

export function isPlaceholderCategory(s: string): boolean {
  const t = s.trim().toLowerCase()
  if (!t) return true
  if (/^[\d.,\s/+\-–—]+$/.test(t)) return true
  return ["n/a", "na", "none", "null", "unknown", "tbd", "n.a.", "#n/a"].includes(t)
}

export interface ConfirmedCategoryRule {
  facilityId: string | null
  cogCategory: string
  contractCategory: string | null
}

export function categoryMappingScopeWhere(
  facilityId: string | null,
): Prisma.CategoryMappingWhereInput {
  return facilityId
    ? { OR: [{ facilityId: null }, { facilityId }] }
    : { facilityId: null }
}

export function mergeConfirmedCategoryRules(
  rules: ConfirmedCategoryRule[],
  facilityId: string | null,
): Map<string, string> {
  const map = new Map<string, string>()
  for (const r of rules) {
    if (r.facilityId === null && r.contractCategory) {
      map.set(normalize(r.cogCategory), r.contractCategory)
    }
  }
  if (!facilityId) return map
  for (const r of rules) {
    if (r.facilityId !== facilityId || !r.contractCategory) continue
    const sourceKey = normalize(r.cogCategory)
    const targetKey = normalize(r.contractCategory)
    const inverse = map.get(targetKey)
    if (inverse !== undefined && normalize(inverse) === sourceKey) map.delete(targetKey)
    map.set(sourceKey, r.contractCategory)
  }
  return map
}

export async function loadConfirmedCategoryMap(
  facilityId: string | null,
): Promise<Map<string, string>> {
  const rows = await prisma.categoryMapping.findMany({
    where: {
      isConfirmed: true,
      contractCategory: { not: null },
      ...categoryMappingScopeWhere(facilityId),
    },
    select: { facilityId: true, cogCategory: true, contractCategory: true },
  })
  return mergeConfirmedCategoryRules(rows, facilityId)
}

export interface FacilityCategoryMaps {
  global: Map<string, string>
  forFacility: (facilityId: string | null) => Map<string, string>
}

export async function loadConfirmedCategoryMapsForFacilities(
  facilityIds: readonly string[],
): Promise<FacilityCategoryMaps> {
  const ids = Array.from(new Set(facilityIds))
  const rows = await prisma.categoryMapping.findMany({
    where: {
      isConfirmed: true,
      contractCategory: { not: null },
      OR: [{ facilityId: null }, ...(ids.length > 0 ? [{ facilityId: { in: ids } }] : [])],
    },
    select: { facilityId: true, cogCategory: true, contractCategory: true },
  })
  const global = mergeConfirmedCategoryRules(rows, null)
  const withOverrides = new Set(
    rows.map((r) => r.facilityId).filter((f): f is string => f !== null),
  )
  const cache = new Map<string, Map<string, string>>()
  return {
    global,
    forFacility: (facilityId) => {
      if (!facilityId || !withOverrides.has(facilityId)) return global
      const hit = cache.get(facilityId)
      if (hit) return hit
      const merged = mergeConfirmedCategoryRules(rows, facilityId)
      cache.set(facilityId, merged)
      return merged
    },
  }
}

export function applyFacilityCategoryMaps<
  T extends { facilityId: string; category: string | null; contractId: string | null },
>(
  rows: T[],
  contractCategoryMap: Map<string, string | null>,
  maps: FacilityCategoryMaps,
): T[] {
  return rows.map((r) => {
    const raw = r.category
      ? r.category
      : r.contractId
        ? (contractCategoryMap.get(r.contractId) ?? null)
        : null
    if (!raw) return r
    const mapped = maps.forFacility(r.facilityId).get(normalize(raw)) ?? raw
    return { ...r, category: mapped }
  })
}

export function applyConfirmedCategoryMapToNames(
  names: string[],
  confirmedMap: Map<string, string>,
): string[] {
  const canonicalIndex = new Map<string, string>()
  for (const [key, target] of confirmedMap) {
    const ck = canonicalizeCategoryName(key)
    if (ck) canonicalIndex.set(ck, target)
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const n of names) {
    const mapped =
      confirmedMap.get(normalize(n)) ??
      canonicalIndex.get(canonicalizeCategoryName(n)) ??
      n
    const key = normalize(mapped)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(mapped)
  }
  return out
}

export async function removeInverseCategoryMapping(
  from: string,
  to: string,
  facilityId: string | null,
  client: PrismaClientOrTx = prisma,
): Promise<number> {
  const res = await client.categoryMapping.deleteMany({
    where: {
      facilityId,
      cogCategory: insensitiveEquals(to),
      contractCategory: insensitiveEquals(from),
    },
  })
  return res.count
}

export function categoryMappingLockKey(facilityId: string | null, cogCategory: string): string {
  return `category_mapping:${facilityId ?? "global"}:${normalize(cogCategory)}`
}

export async function upsertConfirmedCategoryMapping(
  client: Prisma.TransactionClient,
  input: { facilityId: string | null; from: string; to: string },
): Promise<string> {
  const { facilityId, from, to } = input
  await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${categoryMappingLockKey(facilityId, from)}, 0))`
  const existing = await client.categoryMapping.findFirst({
    where: { facilityId, cogCategory: insensitiveEquals(from) },
    select: { id: true },
  })
  let mappingId: string
  if (existing) {
    await client.categoryMapping.update({
      where: { id: existing.id, facilityId },
      data: { contractCategory: to, isConfirmed: true },
    })
    mappingId = existing.id
  } else {
    const created = await client.categoryMapping.create({
      data: { facilityId, cogCategory: from, contractCategory: to, isConfirmed: true },
      select: { id: true },
    })
    mappingId = created.id
  }
  await removeInverseCategoryMapping(from, to, facilityId, client)
  return mappingId
}

export async function resolveCategoryName(
  rawName: string | null | undefined,
  opts: { facilityId: string | null },
): Promise<string | null> {
  const trimmed = (rawName ?? "").trim()
  if (!trimmed || isPlaceholderCategory(trimmed)) return null

  const mapped = (await loadConfirmedCategoryMap(opts.facilityId)).get(normalize(trimmed))
  if (mapped) return mapped

  const all = await loadVisibleCategoryRows(opts.facilityId)
  return matchFromList(trimmed, all)?.name ?? null
}

export async function resolveCategoryNamesBulk(
  rawNames: Array<string | null | undefined>,
  opts: { facilityId: string | null },
): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const unique = Array.from(
    new Set(
      rawNames
        .map((n) => (n ?? "").trim())
        .filter((n) => n && !isPlaceholderCategory(n)),
    ),
  )
  if (unique.length === 0) return result

  const mappingByName = await loadConfirmedCategoryMap(opts.facilityId)

  const all = await loadVisibleCategoryRows(opts.facilityId)

  for (const name of unique) {
    const mapped = mappingByName.get(normalize(name))
    if (mapped) {
      result.set(normalize(name), mapped)
      continue
    }
    const matched = matchFromList(name, all)
    if (matched) result.set(normalize(name), matched.name)
  }

  return result
}

async function loadVisibleCategoryRows(
  facilityId: string | null,
): Promise<CategoryRow[]> {
  const rows = await prisma.productCategory.findMany({
    where: categoryVisibleWhere(facilityId),
    select: { id: true, name: true, facilityId: true },
    orderBy: { createdAt: "asc" },
  })
  return preferOwnCategories(rows, facilityId)
}

function matchFromList(
  name: string,
  rows: CategoryRow[],
): CategoryRow | null {
  const norm = normalize(name)
  const candidates = rows.filter((r) => normalize(r.name) === norm)
  if (candidates.length === 0) return null
  const tier = candidates.filter((r) => r.facilityId === candidates[0].facilityId)
  return tier.find((r) => r.name.trim() === name.trim()) ?? tier[0]
}
