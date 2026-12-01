"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"
import { refreshContractMetricsForVendor } from "@/lib/contracts/refresh-metrics-for-vendor"
import { suggestTarget } from "@/lib/categories/category-suggest"
import {
  loadConfirmedCategoryMap,
  upsertConfirmedCategoryMapping,
} from "@/lib/categories/resolve"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import { serialize } from "@/lib/serialize"
import { revalidatePath } from "next/cache"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

const normalize = normalizeCategoryKey

export interface CogCategoryMapping {
  /** The raw category string as it appears in COG/pricing rows. */
  category: string
  recordCount: number
  totalSpend: number
  /** Confirmed canonical target, if a mapping exists. */
  mappedTo: string | null
  mappedToIsGlobal: boolean
  /** Bug 1/10 follow-up: best-guess canonical target for unmapped rows,
   *  so the dialog can pre-propose it (the user confirms instead of
   *  typing). null when already mapped or no confident match. */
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
    prisma.productCategory.findMany({ select: { name: true } }),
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

  // Merge COG + price-file categories keyed by normalized name; keep the
  // first-seen display label and sum record counts. Price-file rows carry
  // no spend (ContractPricing is a price list, not purchases), so spend
  // comes from COG only.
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
        // Only suggest when not already mapped and not already an exact
        // canonical name (those resolve on their own).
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
  /** Distinct category names on this contract's vendors that resolve to no
   *  ProductCategory and have no confirmed mapping. */
  unmappedCount: number
  /** Up to 5 example unmapped names, highest-spend first. */
  unmappedExamples: string[]
  /** Trailing spend sitting in those unmapped categories. */
  unmappedSpend: number
}

/**
 * Bug 1/10 follow-up (Vick 2026-06-02): "needs mapping" nudge for the
 * contract detail page. Counts category names on the contract's (grouped)
 * vendors that won't attribute because they resolve to no canonical
 * ProductCategory and have no confirmed mapping — so the UI can prompt the
 * user to open "Map Categories" instead of silently under-counting.
 */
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
    prisma.productCategory.findMany({ select: { name: true } }),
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

/**
 * Map a COG category to a canonical category. Retags existing COG rows
 * (facility-scoped), upserts a confirmed CategoryMapping rule so future
 * imports auto-apply it, then recomputes match statuses for the affected
 * vendors so category-scoped contract matching reflects the change.
 * `contractCategory === null` clears the mapping (unmap).
 */
export async function remapCOGCategory(input: {
  cogCategory: string
  contractCategory: string | null
}): Promise<{ recordsUpdated: number }> {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const from = input.cogCategory.trim()
  if (!from) throw new Error("cogCategory required")
  const to = input.contractCategory?.trim() || null

  // 2026-06-09 (Charles "it shows the old ones with no spend"): the dialog
  // MERGES rows by normalize() (trim + collapse internal whitespace), but the
  // retag matched a single `equals` — so a whitespace variant ("JOINT  HIP")
  // merged into the displayed bucket survived the updateMany and reappeared
  // with $0. Compute every stored variant sharing the normalized key and
  // retag them all.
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

  // Capture the vendors whose COG sits in this category so we can recompute
  // their match statuses after the retag (category scope can change which
  // rows are on-contract).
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
  // Contracts whose persisted accrual must be rebuilt after the retag —
  // term-scope rewrites and category-scoped spend both move when names merge.
  const rewrittenTermContractIds = new Set<string>()
  if (to) {
    // All-or-nothing: the COG retag, price-file/term-scope rewrites,
    // CategoryMapping upsert, and taxonomy retarget+prune must commit
    // together — a partial apply would leave the data tagged to the new
    // name while the term scopes / taxonomy still point at the old one
    // (or vice-versa). The recompute fan-out stays OUTSIDE (separate
    // concern, and it must run against committed rows).
    recordsUpdated = await prisma.$transaction(async (tx) => {
    const updated = await tx.cOGRecord.updateMany({
      where: {
        facilityId: facility.id,
        category: { in: variants, mode: "insensitive" },
      },
      data: { category: to },
    })
    const recordsUpdatedInner = updated.count

    // Bug 1/10: retag matching price-file rows too, so the contract's
    // pricing categories line up with COG immediately (not just on the
    // next import). Scoped to this facility via the contract relation.
    await tx.contractPricing.updateMany({
      where: {
        category: { in: variants, mode: "insensitive" },
        contract: { facilityId: facility.id },
      },
      data: { category: to },
    })

    // 2026-06-09: parity retags the original fix missed — the vendor-level
    // price files and any term scoped to the old name (a term scoped to
    // ["JOINT"] stops matching COG retagged to "Ortho-Joints"; canonical
    // variant expansion bridges case/word-order drift, not arbitrary
    // renames).
    await tx.pricingFile.updateMany({
      where: {
        facilityId: facility.id,
        category: { in: variants, mode: "insensitive" },
      },
      data: { category: to },
    })
    // 2026-06-10 (Charles "still showing categories I mapped away"): match
    // terms by CANONICAL key, not exact stored string. `hasSome: variants`
    // only caught whitespace variants of the dialog row — a term storing a
    // word-order/punctuation variant ("Joints-Ortho" vs "Joints Ortho")
    // survived the rewrite and kept rendering the dead name. Fetch every
    // scoped term at the facility and compare canonically.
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

    const oldCat = await tx.productCategory.findFirst({
      where: { name: { equals: from, mode: "insensitive" } },
    })
    const newCat = await tx.productCategory.findFirst({
      where: { name: { equals: to, mode: "insensitive" } },
    })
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
      where: { facilityId: facility.id, cogCategory: { equals: from, mode: "insensitive" } },
    })
    if (removed.count === 0) {
      const globalDefault = await prisma.categoryMapping.findFirst({
        where: {
          facilityId: null,
          cogCategory: { equals: from, mode: "insensitive" },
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

  // Bug #3 (Charles 2026-06-10 "rebates earned and what is calculated in
  // performance are different ... after I edited and saved the rebate and
  // performance rebate now match"): a category remap changes which COG rows
  // fall in a term's scope, but the persisted Rebate accrual rows were only
  // rebuilt on term save / COG import — so the header (persisted) and the
  // Performance timeline (live) diverged until the user happened to re-save
  // a term. Recompute accrual for every contract the remap touched: rewritten
  // term scopes + any contract on the affected vendors.
  if (to) {
    // Review R3: the threshold scalar branches read persisted
    // Contract.complianceRate / currentMarketShare — refresh them first
    // (mirrors the cog-import pipeline's ordering) so compliance terms
    // don't re-qualify tiers against pre-remap values.
    for (const vendorId of vendorIds) {
      try {
        await refreshContractMetricsForVendor({
          vendorId,
          facilityId: facility.id,
        })
      } catch (err) {
        console.warn(
          `[remapCOGCategory] refreshContractMetricsForVendor(${vendorId}) failed:`,
          err,
        )
      }
    }
    // Review R1: group-aware — a grouped contract whose MEMBER vendor's COG
    // was retagged carries that vendor in additionalVendorIds, not vendorId
    // (the recurring group-vendor drift class). Review R2: match the
    // cog-import fan-out's status filter.
    const vendorContracts =
      vendorIds.length > 0
        ? await prisma.contract.findMany({
            where: {
              facilityId: facility.id,
              ...engineEligibleContractWhere(),
              OR: [
                { vendorId: { in: vendorIds } },
                ...vendorIds.map((v) => ({
                  additionalVendorIds: { has: v },
                })),
              ],
            },
            select: { id: true },
          })
        : []
    const contractIdsToRecompute = new Set([
      ...rewrittenTermContractIds,
      ...vendorContracts.map((c) => c.id),
    ])
    for (const cId of contractIdsToRecompute) {
      try {
        await recomputeAccrualForContract(cId)
      } catch (err) {
        console.warn(
          `[remapCOGCategory] recomputeAccrualForContract(${cId}) failed:`,
          err,
        )
      }
    }
  }

  revalidatePath("/dashboard/cog-data")
  revalidatePath("/dashboard/contracts")
  revalidatePath("/dashboard/settings")
  return { recordsUpdated }
}
