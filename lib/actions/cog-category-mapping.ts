"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import {
  invalidateContractAnalytics,
  invalidateFacilityAnalytics,
} from "@/lib/actions/analytics/_cache"
import { suggestTarget } from "@/lib/categories/category-suggest"
import {
  loadConfirmedCategoryMap,
  upsertConfirmedCategoryMapping,
} from "@/lib/categories/resolve"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import { serialize } from "@/lib/serialize"
import { revalidatePath } from "next/cache"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"
import {
  categoryVisibleWhere,
  findVisibleCategoryByName,
} from "@/lib/categories/category-scope"

const normalize = normalizeCategoryKey

export interface CogCategoryMapping {
  category: string
  recordCount: number
  totalSpend: number
  mappedTo: string | null
  mappedToIsGlobal: boolean
  suggestedTarget: string | null
}

export async function getCOGCategoryMappings(): Promise<CogCategoryMapping[]> {
  const { facility } = await requireFacility()

  const [cogGrouped, pricingGrouped] = await Promise.all([
    prisma.cOGRecord.groupBy({
      by: ["category"],
      where: { facilityId: facility.id, category: { not: null } },
      _count: { _all: true },
      _sum: { extendedPrice: true },
    }),
    prisma.contractPricing.groupBy({
      by: ["category"],
      where: { category: { not: null }, contract: { facilityId: facility.id } },
      _count: { _all: true },
    }),
  ])

  const [byName, productCategories, facilityRules] = await Promise.all([
    loadConfirmedCategoryMap(facility.id),
    prisma.productCategory.findMany({
      where: categoryVisibleWhere(facility.id),
      select: { name: true },
    }),
    prisma.categoryMapping.findMany({
      where: { facilityId: facility.id, isConfirmed: true, contractCategory: { not: null } },
      select: { cogCategory: true },
    }),
  ])
  const facilityRuleKeys = new Set(facilityRules.map((r) => normalize(r.cogCategory)))
  const confirmedSourceKeys = new Set(byName.keys())
  const canonicalNames = productCategories
    .map((p) => p.name)
    .filter((n) => !confirmedSourceKeys.has(normalize(n)))

  const merged = new Map<
    string,
    { category: string; recordCount: number; totalSpend: number }
  >()
  const add = (raw: string | null, count: number, spend: number) => {
    const category = (raw ?? "").trim()
    if (!category) return
    const key = normalize(category)
    const cur = merged.get(key) ?? { category, recordCount: 0, totalSpend: 0 }
    cur.recordCount += count
    cur.totalSpend += spend
    merged.set(key, cur)
  }
  for (const g of cogGrouped) {
    add(g.category, g._count?._all ?? 0, Number(g._sum?.extendedPrice ?? 0))
  }
  for (const g of pricingGrouped) {
    add(g.category, g._count?._all ?? 0, 0)
  }

  return Array.from(merged.values())
    .map((r) => {
      const mappedTo = byName.get(normalize(r.category)) ?? null
      return {
        ...r,
        mappedTo,
        mappedToIsGlobal: mappedTo !== null && !facilityRuleKeys.has(normalize(r.category)),
        suggestedTarget:
          mappedTo ||
          canonicalNames.some((n) => normalize(n) === normalize(r.category))
            ? null
            : suggestTarget(r.category, canonicalNames),
      }
    })
    .sort((a, b) => b.totalSpend - a.totalSpend || b.recordCount - a.recordCount)
}

export interface ContractCategoryHealth {
  unmappedCount: number
  unmappedExamples: string[]
  unmappedSpend: number
}

export async function getContractCategoryHealth(
  contractId: string,
): Promise<ContractCategoryHealth> {
  const { facility } = await requireFacility()
  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { vendorId: true, additionalVendorIds: true },
  })
  const vendorIds = contractVendorIds(contract)
  if (vendorIds.length === 0)
    return { unmappedCount: 0, unmappedExamples: [], unmappedSpend: 0 }

  const [grouped, productCategories, confirmedMap] = await Promise.all([
    prisma.cOGRecord.groupBy({
      by: ["category"],
      where: {
        facilityId: facility.id,
        vendorId: { in: vendorIds },
        category: { not: null },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.productCategory.findMany({
      where: categoryVisibleWhere(facility.id),
      select: { name: true },
    }),
    loadConfirmedCategoryMap(facility.id),
  ])
  const canonical = new Set(productCategories.map((p) => normalize(p.name)))
  const mapped = new Set(confirmedMap.keys())

  const unmapped = grouped
    .map((g) => ({
      category: (g.category ?? "").trim(),
      spend: Number(g._sum?.extendedPrice ?? 0),
    }))
    .filter(
      (r) =>
        r.category &&
        !canonical.has(normalize(r.category)) &&
        !mapped.has(normalize(r.category)),
    )
    .sort((a, b) => b.spend - a.spend)

  return serialize({
    unmappedCount: unmapped.length,
    unmappedExamples: unmapped.slice(0, 5).map((u) => u.category),
    unmappedSpend: unmapped.reduce((s, u) => s + u.spend, 0),
  })
}

export async function remapCOGCategory(input: {
  cogCategory: string
  contractCategory: string | null
}): Promise<{
  recordsUpdated: number
  recomputeFailures: { step: string; reason: string }[]
}> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const from = input.cogCategory.trim()
  if (!from) throw new Error("cogCategory required")
  const to = input.contractCategory?.trim() || null

  const [cogCatRows, pricingCatRows] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: { facilityId: facility.id },
      distinct: ["category"],
      select: { category: true },
    }),
    prisma.contractPricing.findMany({
      where: { contract: { facilityId: facility.id } },
      distinct: ["category"],
      select: { category: true },
    }),
  ])
  const fromKey = normalize(from)
  const variants = Array.from(
    new Set([
      from,
      ...[...cogCatRows, ...pricingCatRows]
        .map((r) => r.category)
        .filter((c): c is string => !!c && normalize(c) === fromKey),
    ]),
  )

  const affected = await prisma.cOGRecord.findMany({
    where: {
      facilityId: facility.id,
      category: { in: variants, mode: "insensitive" },
    },
    select: { vendorId: true },
    distinct: ["vendorId"],
  })
  const vendorIds = affected
    .map((r) => r.vendorId)
    .filter((v): v is string => !!v)

  let recordsUpdated = 0
  const rewrittenTermContractIds = new Set<string>()
  if (to) {
    recordsUpdated = await prisma.$transaction(async (tx) => {
    const updated = await tx.cOGRecord.updateMany({
      where: {
        facilityId: facility.id,
        category: { in: variants, mode: "insensitive" },
      },
      data: { category: to },
    })
    const recordsUpdatedInner = updated.count

    await tx.contractPricing.updateMany({
      where: {
        category: { in: variants, mode: "insensitive" },
        contract: { facilityId: facility.id },
      },
      data: { category: to },
    })

    await tx.pricingFile.updateMany({
      where: {
        facilityId: facility.id,
        category: { in: variants, mode: "insensitive" },
      },
      data: { category: to },
    })
    const fromCanonical = canonicalizeCategoryName(from)
    const scopedTerms = await tx.contractTerm.findMany({
      where: {
        categories: { isEmpty: false },
        contract: { facilityId: facility.id },
      },
      select: { id: true, categories: true, contractId: true },
    })
    for (const t of scopedTerms) {
      const matches = t.categories.some(
        (c) =>
          normalize(c) === fromKey ||
          canonicalizeCategoryName(c) === fromCanonical,
      )
      if (!matches) continue
      const next = Array.from(
        new Set(
          t.categories.map((c) =>
            normalize(c) === fromKey ||
            canonicalizeCategoryName(c) === fromCanonical
              ? to
              : c,
          ),
        ),
      )
      await tx.contractTerm.update({
        where: { id: t.id, contract: { facilityId: facility.id } },
        data: { categories: next },
      })
      rewrittenTermContractIds.add(t.contractId)
    }

    await upsertConfirmedCategoryMapping(tx, { facilityId: facility.id, from, to })

    const oldCat = await findVisibleCategoryByName(tx, facility.id, from)
    const newCat = await findVisibleCategoryByName(tx, facility.id, to)
    if (oldCat && newCat && oldCat.id !== newCat.id) {
      await tx.contract.updateMany({
        where: { productCategoryId: oldCat.id, ...contractsOwnedByFacility(facility.id) },
        data: { productCategoryId: newCat.id },
      })
      const haveNew = await tx.contractProductCategory.findMany({
        where: { productCategoryId: newCat.id, contract: contractsOwnedByFacility(facility.id) },
        select: { contractId: true },
      })
      await tx.contractProductCategory.deleteMany({
        where: {
          productCategoryId: oldCat.id,
          contractId: { in: haveNew.map((h) => h.contractId) },
          contract: contractsOwnedByFacility(facility.id),
        },
      })
      await tx.contractProductCategory.updateMany({
        where: { productCategoryId: oldCat.id, contract: contractsOwnedByFacility(facility.id) },
        data: { productCategoryId: newCat.id },
      })
    }
    return recordsUpdatedInner
    }, { timeout: 30_000 })
  } else {
    const removed = await prisma.categoryMapping.deleteMany({
      where: { facilityId: facility.id, cogCategory: insensitiveEquals(from) },
    })
    if (removed.count === 0) {
      const globalDefault = await prisma.categoryMapping.findFirst({
        where: {
          facilityId: null,
          cogCategory: insensitiveEquals(from),
          isConfirmed: true,
          contractCategory: { not: null },
        },
        select: { contractCategory: true },
      })
      if (globalDefault) {
        throw new Error(
          `"${from}" → "${globalDefault.contractCategory}" is a global default mapping and can't be removed here. Pick another category or "Keep as-is" to override it for your facility.`,
        )
      }
    }
  }

  for (const vendorId of vendorIds) {
    await recomputeMatchStatusesForVendor(vendorId, facility.id)
  }

  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds, {
    includeContractIds: [...rewrittenTermContractIds],
  })
  for (const contractId of accrualReport.recomputedContractIds) {
    await invalidateContractAnalytics(contractId)
  }
  await invalidateFacilityAnalytics(facility.id)

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard/settings")
  return {
    recordsUpdated,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}
