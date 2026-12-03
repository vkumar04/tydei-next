"use server"

import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import { contractOwnershipWhere, contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import {
  resolveCategoryNamesBulk,
  isPlaceholderCategory,
  upsertConfirmedCategoryMapping,
} from "@/lib/categories/resolve"
import { applyCategoryRemap } from "@/lib/categories/apply-category-remap"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"
import {
  pricingFiltersSchema,
  bulkImportPricingSchema,
  type PricingFilters,
  type BulkImportPricingInput,
} from "@/lib/validators/pricing-files"
import type { Prisma } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { logAudit } from "@/lib/audit"
import {
  ensureCarveOutTermFromPricing,
  populateCarveOutTermsForContract,
  type CarveOutNeedsConfirmation,
} from "@/lib/contracts/populate-carveout-terms"
import { sanitizePricingRow } from "@/lib/contracts/pricing-row-sanitize"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import {
  accrualRecomputeWarnings,
  recomputeAccrualsAfterCogChange,
} from "@/lib/contracts/recompute/after-cog-change"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import type { ContractPricingItem } from "./pricing-files-types"
import { raiseStatementTimeout } from "@/lib/db-statement-timeout"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

async function persistConfirmedCategoryRemap(
  facilityId: string,
  categoryRemap: Record<string, string> | undefined,
): Promise<void> {
  if (!categoryRemap) return
  for (const [rawDetected, canonical] of Object.entries(categoryRemap)) {
    const from = rawDetected.trim()
    const to = canonical.trim()
    if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue
    try {
      await prisma.$transaction((tx) =>
        upsertConfirmedCategoryMapping(tx, { facilityId, from, to }),
      )
    } catch (err) {
      console.error("[pricing-import] persist category remap failed:", err, {
        facilityId,
        rawDetected: from,
        canonical: to,
      })
    }
  }
}

export type UnifiedPricingRow = {
  id: string
  source: "file" | "contract"
  vendorItemNo: string
  productDescription: string
  vendor: { id: string; name: string }
  category: string | null
  listPrice: string | null
  contractPrice: string | null
  carveOutPercent: string | null
  contractId: string | null
  contractName: string | null
}

export async function getPricingFiles(input: PricingFilters) {
  const { facility } = await requireFacility()
  const filters = pricingFiltersSchema.parse(input)

  const fileWhere: Prisma.PricingFileWhereInput = {
    facilityId: facility.id,
    ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
  }

  const contractPricingWhere: Prisma.ContractPricingWhereInput = {
    contract: {
      facilityId: facility.id,
      ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
    },
  }

  const [files, contractRows] = await Promise.all([
    prisma.pricingFile.findMany({
      where: fileWhere,
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.contractPricing.findMany({
      where: contractPricingWhere,
      include: {
        contract: {
          select: {
            id: true,
            name: true,
            vendor: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
  ])

  const fileRows: UnifiedPricingRow[] = files.map((f) => ({
    id: f.id,
    source: "file",
    vendorItemNo: f.vendorItemNo,
    productDescription: f.productDescription,
    vendor: f.vendor,
    category: f.category,
    listPrice: f.listPrice ? f.listPrice.toString() : null,
    contractPrice: f.contractPrice ? f.contractPrice.toString() : null,
    carveOutPercent: f.carveOutPercent ? f.carveOutPercent.toString() : null,
    contractId: null,
    contractName: null,
  }))

  const contractPricingRows: UnifiedPricingRow[] = contractRows.map((r) => ({
    id: r.id,
    source: "contract",
    vendorItemNo: r.vendorItemNo,
    productDescription: r.description ?? r.vendorItemNo,
    vendor: r.contract.vendor,
    category: r.category,
    listPrice: r.listPrice ? r.listPrice.toString() : null,
    contractPrice: r.unitPrice.toString(),
    carveOutPercent: r.carveOutPercent ? r.carveOutPercent.toString() : null,
    contractId: r.contract.id,
    contractName: r.contract.name,
  }))

  const merged = [...fileRows, ...contractPricingRows]

  return { files: merged, total: merged.length }
}

const PRICING_BATCH_SIZE = 500

export async function bulkImportPricingFiles(input: BulkImportPricingInput) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const data = bulkImportPricingSchema.parse(input)

  let imported = 0
  let errors = 0

  const remap = data.categoryRemap ?? {}
  const canonicalCategoryMap = await resolveCategoryNamesBulk(
    data.records.map((r) => applyCategoryRemap(r.category, remap)),
    { facilityId: facility.id },
  )
  const canonicalize = (raw: string | null | undefined): string | null => {
    const effective = applyCategoryRemap(raw, remap)
    if (!effective || isPlaceholderCategory(effective)) return null
    const key = normalizeCategoryKey(effective)
    return canonicalCategoryMap.get(key) ?? (effective.trim() || null)
  }

  for (let i = 0; i < data.records.length; i += PRICING_BATCH_SIZE) {
    const batch = data.records.slice(i, i + PRICING_BATCH_SIZE)
    try {
      const result = await prisma.pricingFile.createMany({
        data: batch.map((record) => ({
          vendorId: data.vendorId,
          facilityId: facility.id,
          vendorItemNo: record.vendorItemNo,
          manufacturerNo: record.manufacturerNo,
          productDescription: record.productDescription,
          listPrice: record.listPrice,
          contractPrice: record.contractPrice,
          effectiveDate: new Date(record.effectiveDate),
          expirationDate: record.expirationDate
            ? new Date(record.expirationDate)
            : null,
          category: canonicalize(record.category),
          uom: record.uom,
        })),
      })
      imported += result.count
    } catch {
      errors += batch.length
    }
  }

  await persistConfirmedCategoryRemap(facility.id, data.categoryRemap)

  await logAudit({
    userId: user.id,
    action: "pricing.imported",
    entityType: "pricingFile",
    metadata: { vendorId: data.vendorId, imported, errors, totalRecords: data.records.length },
  })

  return { imported, errors }
}

export async function deletePricingFilesByVendor(
  vendorId: string,
  facilityId: string
) {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  if (facility.id !== facilityId) {
    throw new Error("Facility mismatch")
  }

  await prisma.contractPricing.deleteMany({
    where: {
      contract: { facilityId: facility.id },
      vendorItemNo: {
        in: (
          await prisma.pricingFile.findMany({
            where: { vendorId, facilityId: facility.id },
            select: { vendorItemNo: true },
          })
        ).map((p) => p.vendorItemNo),
      },
    },
  })

  const { count } = await prisma.pricingFile.deleteMany({
    where: { vendorId, facilityId: facility.id },
  })

  await logAudit({
    userId: user.id,
    action: "pricing.deleted_by_vendor",
    entityType: "pricingFile",
    metadata: { vendorId, deleted: count },
  })

  return { deleted: count }
}

export interface UploadedPricingFileRow {
  vendorId: string
  vendorName: string
  recordCount: number
  uniqueItems: number
  latestUploadDate: string
  earliestEffectiveDate: string | null
  latestExpirationDate: string | null
}

export async function getUploadedPricingFiles(): Promise<
  UploadedPricingFileRow[]
> {
  const { facility } = await requireFacility()

  const [fileGroups, fileUniqueItems] = await Promise.all([
    prisma.pricingFile.groupBy({
      by: ["vendorId"],
      where: { facilityId: facility.id },
      _count: { _all: true },
      _max: { createdAt: true, expirationDate: true },
      _min: { effectiveDate: true },
    }),
    prisma.pricingFile.groupBy({
      by: ["vendorId", "vendorItemNo"],
      where: { facilityId: facility.id },
    }),
  ])

  const contractRows = await prisma.contractPricing.findMany({
    where: { contract: { facilityId: facility.id } },
    select: {
      vendorItemNo: true,
      effectiveDate: true,
      expirationDate: true,
      createdAt: true,
      contract: { select: { vendorId: true } },
    },
  })

  type Aggregate = {
    vendorId: string
    recordCount: number
    uniqueItemNos: Set<string>
    latestUpload: Date | null
    earliestEffective: Date | null
    latestExpiration: Date | null
  }
  const byVendor = new Map<string, Aggregate>()
  const ensure = (vendorId: string): Aggregate => {
    let agg = byVendor.get(vendorId)
    if (!agg) {
      agg = {
        vendorId,
        recordCount: 0,
        uniqueItemNos: new Set(),
        latestUpload: null,
        earliestEffective: null,
        latestExpiration: null,
      }
      byVendor.set(vendorId, agg)
    }
    return agg
  }

  for (const g of fileGroups) {
    const agg = ensure(g.vendorId)
    agg.recordCount += g._count._all
    if (g._max.createdAt && (!agg.latestUpload || g._max.createdAt > agg.latestUpload)) {
      agg.latestUpload = g._max.createdAt
    }
    if (g._min.effectiveDate && (!agg.earliestEffective || g._min.effectiveDate < agg.earliestEffective)) {
      agg.earliestEffective = g._min.effectiveDate
    }
    if (g._max.expirationDate && (!agg.latestExpiration || g._max.expirationDate > agg.latestExpiration)) {
      agg.latestExpiration = g._max.expirationDate
    }
  }
  for (const u of fileUniqueItems) {
    ensure(u.vendorId).uniqueItemNos.add(u.vendorItemNo)
  }
  for (const r of contractRows) {
    const agg = ensure(r.contract.vendorId)
    agg.recordCount += 1
    agg.uniqueItemNos.add(r.vendorItemNo)
    if (r.createdAt && (!agg.latestUpload || r.createdAt > agg.latestUpload)) {
      agg.latestUpload = r.createdAt
    }
    if (r.effectiveDate && (!agg.earliestEffective || r.effectiveDate < agg.earliestEffective)) {
      agg.earliestEffective = r.effectiveDate
    }
    if (r.expirationDate && (!agg.latestExpiration || r.expirationDate > agg.latestExpiration)) {
      agg.latestExpiration = r.expirationDate
    }
  }

  if (byVendor.size === 0) return []

  const vendorIds = Array.from(byVendor.keys())
  const vendors = await prisma.vendor.findMany({
    where: { id: { in: vendorIds } },
    select: { id: true, name: true },
  })
  const vendorById = new Map(vendors.map((v) => [v.id, v.name]))

  const rows: UploadedPricingFileRow[] = Array.from(byVendor.values()).map(
    (agg) => ({
      vendorId: agg.vendorId,
      vendorName: vendorById.get(agg.vendorId) ?? "Unknown vendor",
      recordCount: agg.recordCount,
      uniqueItems: agg.uniqueItemNos.size,
      latestUploadDate: (agg.latestUpload ?? new Date()).toISOString(),
      earliestEffectiveDate: agg.earliestEffective
        ? agg.earliestEffective.toISOString()
        : null,
      latestExpirationDate: agg.latestExpiration
        ? agg.latestExpiration.toISOString()
        : null,
    }),
  )

  rows.sort(
    (a, b) =>
      new Date(b.latestUploadDate).getTime() -
      new Date(a.latestUploadDate).getTime(),
  )
  return rows
}

export async function deletePricingFile(id: string): Promise<{ id: string }> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()

  const row = await prisma.pricingFile.findFirst({
    where: { id, facilityId: facility.id },
    select: { id: true, vendorId: true, vendorItemNo: true },
  })
  if (!row) throw new Error("Pricing row not found")

  await prisma.contractPricing.deleteMany({
    where: {
      contract: { facilityId: facility.id },
      vendorItemNo: row.vendorItemNo,
    },
  })
  await prisma.pricingFile.delete({ where: { id, facilityId: facility.id } })

  await logAudit({
    userId: user.id,
    action: "pricing.deleted",
    entityType: "pricingFile",
    entityId: id,
    metadata: { vendorId: row.vendorId },
  })

  return { id }
}

export type { ContractPricingItem } from "./pricing-files-types"

export async function importContractPricing(input: {
  contractId: string
  items: ContractPricingItem[]
  categoryRemap?: Record<string, string>
  mode?: "replace" | "append"
  skipPostProcessing?: boolean
}) {
  const mode = input.mode ?? "replace"
  const skipPostProcessing = input.skipPostProcessing ?? false
  const session = await requireFacility()
  const { facility } = session
  await requireCanMutate()
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true, vendorId: true, additionalVendorIds: true },
  })

  if (input.items.length === 0) return { imported: 0 }
  const countPricingRows = async (): Promise<number | null> => {
    try {
      return await prisma.contractPricing.count({ where: { contractId: input.contractId } })
    } catch (err) {
      console.error("[importContractPricing] audit row count failed", err, {
        contractId: input.contractId,
      })
      return null
    }
  }
  const rowsBefore = await countPricingRows()
  const auditImport = async (extra: {
    imported: number
    carveOutTermCreated: boolean
    carveOutConfirmationOffered: boolean
    postProcessed: boolean
  }) => {
    const userId = session.user?.id
    if (!userId) return
    const rowsAfter = await countPricingRows()
    await logAudit({
      userId,
      action: "pricing.contract_pricing_imported",
      entityType: "contract",
      entityId: input.contractId,
      metadata: {
        mode: mode === "append" ? "merge" : "replace",
        rowsSubmitted: input.items.length,
        rowsBefore,
        rowsAfter,
        ...extra,
      },
    })
  }

  const indexByItemNo = new Map<string, number>()
  const dedupedItems: ContractPricingItem[] = []
  for (const item of input.items) {
    const raw = item.vendorItemNo
    if (!raw || typeof raw !== "string") continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = normalizeSku(trimmed) || trimmed.toUpperCase()
    const existing = indexByItemNo.get(key)
    const normalized = { ...item, vendorItemNo: trimmed }
    if (existing !== undefined) {
      dedupedItems[existing] = normalized
    } else {
      indexByItemNo.set(key, dedupedItems.length)
      dedupedItems.push(normalized)
    }
  }

  const remap = input.categoryRemap ?? {}
  const categoryMap = await resolveCategoryNamesBulk(
    dedupedItems.map((it) => applyCategoryRemap(it.category, remap)),
    { facilityId: facility.id },
  )
  const canonicalizeCategory = (raw: string | undefined): string | undefined => {
    const effective = applyCategoryRemap(raw, remap)
    if (!effective || isPlaceholderCategory(effective)) return undefined
    const key = normalizeCategoryKey(effective)
    return categoryMap.get(key) ?? (effective.trim() || undefined)
  }

  const BATCH = 1000
  let imported = 0

  await prisma.$transaction(
    async (tx) => {
      await raiseStatementTimeout(tx)
      if (mode === "replace") {
        await tx.contractPricing.deleteMany({
          where: { contractId: input.contractId },
        })
      } else {
        const incomingKeys = new Set(indexByItemNo.keys())
        const existingRows = await tx.contractPricing.findMany({
          where: { contractId: input.contractId },
          select: { id: true, vendorItemNo: true },
        })
        const replacedIds = existingRows
          .filter((r) =>
            incomingKeys.has(normalizeSku(r.vendorItemNo) || r.vendorItemNo.trim().toUpperCase()),
          )
          .map((r) => r.id)
        for (let i = 0; i < replacedIds.length; i += BATCH) {
          await tx.contractPricing.deleteMany({
            where: { contractId: input.contractId, id: { in: replacedIds.slice(i, i + BATCH) } },
          })
        }
      }
      for (let i = 0; i < dedupedItems.length; i += BATCH) {
        const batch = dedupedItems.slice(i, i + BATCH)
        const result = await tx.contractPricing.createMany({
          data: batch.map((item) => {
            const row = sanitizePricingRow(item)
            return {
              contractId: input.contractId,
              vendorItemNo: row.vendorItemNo,
              description: row.description,
              category: canonicalizeCategory(row.category),
              unitPrice: row.unitPrice,
              listPrice: row.listPrice,
              uom: row.uom,
              carveOutPercent: row.carveOutPercent,
              effectiveDate: row.effectiveDate,
              expirationDate: row.expirationDate,
            }
          }),
        })
        imported += result.count
      }
    },
    {
      maxWait: 30_000,
      timeout: 120_000,
    },
  )

  if (skipPostProcessing) {
    await auditImport({
      imported,
      carveOutTermCreated: false,
      carveOutConfirmationOffered: false,
      postProcessed: false,
    })
    return {
      imported,
      carveOutLinked: 0,
      carveOutTermCreated: false,
      carveOutNeedsConfirmation: null,
      recomputeFailures: [],
    }
  }

  await persistConfirmedCategoryRemap(facility.id, input.categoryRemap)

  let carveOutLinked = 0
  let carveOutTermCreated = false
  let carveOutNeedsConfirmation: CarveOutNeedsConfirmation | null = null
  try {
    const ensured = await ensureCarveOutTermFromPricing(input.contractId)
    carveOutTermCreated = ensured.created
    carveOutNeedsConfirmation = ensured.needsConfirmation ?? null
  } catch (err) {
    console.warn(
      "[importContractPricing] carve-out term auto-create failed:",
      err,
      { contractId: input.contractId },
    )
  }
  try {
    const r = await populateCarveOutTermsForContract(input.contractId)
    carveOutLinked = r.productsLinked
  } catch (err) {
    console.warn(
      "[importContractPricing] carve-out auto-populate failed:",
      err,
      { contractId: input.contractId },
    )
  }

  const vendorIds = contractVendorIds(contract)
  for (const vendorId of vendorIds) {
    try {
      await recomputeMatchStatusesForVendor(prisma, {
        vendorId,
        facilityId: facility.id,
      })
    } catch (err) {
      console.error(
        `[importContractPricing] recomputeMatchStatusesForVendor(${vendorId}, ${facility.id}) failed:`,
        err,
        { contractId: input.contractId },
      )
    }
  }

  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds, {
    includeContractIds: [input.contractId],
  })

  await auditImport({
    imported,
    carveOutTermCreated,
    carveOutConfirmationOffered: carveOutNeedsConfirmation !== null,
    postProcessed: true,
  })

  return {
    imported,
    carveOutLinked,
    carveOutTermCreated,
    carveOutNeedsConfirmation,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

export async function resolvePricingCarveOut(input: {
  contractId: string
  decision: "create" | "discard"
}): Promise<{
  carveOutTermCreated: boolean
  carveOutLinked: number
  ratesCleared: number
  recomputeFailures: { step: string; reason: string }[]
}> {
  const { facility, user } = await requireFacility()
  await requireCanMutate()
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(input.contractId, facility.id),
    select: { id: true, vendorId: true, additionalVendorIds: true },
  })

  if (input.decision === "discard") {
    const hasCarveOutTerm = await prisma.contractTerm.findFirst({
      where: { contractId: contract.id, termType: "carve_out" },
      select: { id: true },
    })
    if (hasCarveOutTerm) {
      throw new Error(
        "This contract already has a carve-out term. Remove the term before clearing the carve-out rates.",
      )
    }
    const cleared = await prisma.contractPricing.updateMany({
      where: { contractId: contract.id, carveOutPercent: { not: null } },
      data: { carveOutPercent: null },
    })
    await logAudit({
      userId: user.id,
      action: "pricing.carve_out_discarded",
      entityType: "contract",
      entityId: contract.id,
      metadata: { ratesCleared: cleared.count },
    })
    return {
      carveOutTermCreated: false,
      carveOutLinked: 0,
      ratesCleared: cleared.count,
      recomputeFailures: [],
    }
  }

  const ensured = await ensureCarveOutTermFromPricing(contract.id, { confirmed: true })
  const populated = await populateCarveOutTermsForContract(contract.id)
  await logAudit({
    userId: user.id,
    action: "pricing.carve_out_confirmed",
    entityType: "contract",
    entityId: contract.id,
    metadata: { termCreated: ensured.created, productsLinked: populated.productsLinked },
  })
  const vendorIds = contractVendorIds(contract)
  const accrualReport = await recomputeAccrualsAfterCogChange(facility.id, vendorIds, {
    includeContractIds: [contract.id],
  })
  return {
    carveOutTermCreated: ensured.created,
    carveOutLinked: populated.productsLinked,
    ratesCleared: 0,
    recomputeFailures: accrualRecomputeWarnings(accrualReport),
  }
}

export async function resolvePricingCarveOutSafe(input: {
  contractId: string
  decision: "create" | "discard"
}): Promise<SafeResult<Awaited<ReturnType<typeof resolvePricingCarveOut>>>> {
  return toSafeResult(
    "resolvePricingCarveOut",
    { contractId: input.contractId, decision: input.decision },
    () => resolvePricingCarveOut(input),
  )
}

export async function importContractPricingSafe(input: {
  contractId: string
  items: ContractPricingItem[]
  categoryRemap?: Record<string, string>
  mode?: "replace" | "append"
  skipPostProcessing?: boolean
}): Promise<SafeResult<Awaited<ReturnType<typeof importContractPricing>>>> {
  return toSafeResult(
    "importContractPricing",
    { contractId: input.contractId, itemCount: input.items.length },
    () => importContractPricing(input),
  )
}

export async function updateContractPricing(id: string, data: {
  unitPrice?: number
  listPrice?: number
  description?: string
  category?: string
  uom?: string
}) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const existing = await prisma.contractPricing.findUniqueOrThrow({
    where: { id, contract: contractsOwnedByFacility(facility.id) },
    select: { contractId: true },
  })
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(existing.contractId, facility.id),
    select: { id: true },
  })
  // auth-scope-scanner-skip: contractOwnershipWhere already verified ownership above
  const record = await prisma.contractPricing.update({
    where: { id },
    data: {
      ...(data.unitPrice !== undefined && { unitPrice: data.unitPrice }),
      ...(data.listPrice !== undefined && { listPrice: data.listPrice }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.category !== undefined && { category: data.category }),
      ...(data.uom !== undefined && { uom: data.uom }),
    },
  })
  return serialize(record)
}

export async function getContractPricing(contractId: string) {
  const { facility } = await requireFacility()
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: { id: true },
  })
  const records = await prisma.contractPricing.findMany({
    where: { contractId },
    orderBy: [{ category: "asc" }, { vendorItemNo: "asc" }],
  })
  return serialize(records)
}

export async function getVendorContractPricing(contractId: string) {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: { id: true },
  })
  const records = await prisma.contractPricing.findMany({
    where: { contractId },
    orderBy: [{ category: "asc" }, { vendorItemNo: "asc" }],
  })
  return serialize(records)
}

export async function deleteContractPricing(id: string) {
  const { facility } = await requireFacility()
  await requireCanMutate()
  const existing = await prisma.contractPricing.findUniqueOrThrow({
    where: { id, contract: contractsOwnedByFacility(facility.id) },
    select: { contractId: true },
  })
  await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(existing.contractId, facility.id),
    select: { id: true },
  })
  await prisma.contractPricing.delete({ where: { id } })
}
