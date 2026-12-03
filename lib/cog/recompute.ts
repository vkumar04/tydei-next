
import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client"
import {
  matchCOGRecordToContract,
  PRICE_VARIANCE_THRESHOLD,
  type ContractForMatch,
  type ContractPricingItemForMatch,
  type MatchResult,
} from "@/lib/contracts/match"
import { enrichCOGRecord } from "@/lib/cog/enrichment"
import {
  enrichmentChanged,
  writeCogEnrichment,
  type CogEnrichmentWrite,
} from "@/lib/cog/enrichment-write"
import {
  resolveContractForCOG,
  type ContractCandidate,
  type PricingCandidate,
  type ResolveContext,
} from "@/lib/cog/match"
import { prisma as defaultPrisma } from "@/lib/db"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import {
  engineEligibleContractWhere,
  isEngineEligibleStatus,
} from "@/lib/contracts/lifecycle-status"

type Db = PrismaClient | Prisma.TransactionClient

export async function loadContractsForVendor(
  db: Db,
  vendorId: string,
  facilityId: string,
): Promise<ContractForMatch[]> {
  const contracts = await db.contract.findMany({
    where: {
      OR: [{ vendorId }, { additionalVendorIds: { has: vendorId } }],
      ...engineEligibleContractWhere(),
      AND: [
        {
          OR: [
            { facilityId },
            { contractFacilities: { some: { facilityId } } },
          ],
        },
      ],
    },
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      status: true,
      effectiveDate: true,
      expirationDate: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      pricingItems: {
        select: {
          vendorItemNo: true,
          unitPrice: true,
          listPrice: true,
          category: true,
        },
      },
      terms: {
        select: {
          appliesTo: true,
          categories: true,
          referenceNumbers: true,
        },
      },
    },
    orderBy: [{ effectiveDate: "desc" }, { id: "asc" }],
  })

  return contracts.map((c) => {
    const rawIds = [c.facilityId, ...c.contractFacilities.map((cf) => cf.facilityId)]
    const facilityIds = Array.from(new Set(rawIds.filter((x): x is string => x !== null)))
    const pricingItems: ContractPricingItemForMatch[] = c.pricingItems.map((p) => ({
      vendorItemNo: p.vendorItemNo,
      unitPrice: Number(p.unitPrice),
      listPrice: p.listPrice === null ? null : Number(p.listPrice),
      category: (p as { category?: string | null }).category ?? null,
    }))
    return {
      id: c.id,
      vendorId: c.vendorId,
      additionalVendorIds: c.additionalVendorIds ?? [],
      status: c.status,
      effectiveDate: c.effectiveDate,
      expirationDate: c.expirationDate,
      facilityIds,
      pricingItems,
      terms: (c.terms ?? []).map((t) => ({
        appliesTo: t.appliesTo,
        categories: t.categories,
      })),
      referenceNumbers: Array.from(
        new Set(
          (c.terms ?? [])
            .flatMap((t) => t.referenceNumbers ?? [])
            .map((r) => normalizeSku(r))
            .filter((r) => r.length > 0),
        ),
      ),
    }
  })
}

export async function recomputeMatchStatusesForVendor(
  db: Db,
  input: { vendorId: string; facilityId: string },
): Promise<{
  total: number
  updated: number
  onContract: number
  priceVariance: number
  offContract: number
  outOfScope: number
  unknownVendor: number
  changedContractIds: string[]
}>
export async function recomputeMatchStatusesForVendor(
  vendorId: string,
  facilityId: string,
): Promise<{
  total: number
  updated: number
  onContract: number
  priceVariance: number
  offContract: number
  outOfScope: number
  unknownVendor: number
  changedContractIds: string[]
}>
export async function recomputeMatchStatusesForVendor(
  dbOrVendorId: Db | string,
  inputOrFacilityId: { vendorId: string; facilityId: string } | string,
): Promise<{
  total: number
  updated: number
  onContract: number
  priceVariance: number
  offContract: number
  outOfScope: number
  unknownVendor: number
  changedContractIds: string[]
}> {
  const db: Db =
    typeof dbOrVendorId === "string" ? defaultPrisma : dbOrVendorId
  const { vendorId, facilityId } =
    typeof dbOrVendorId === "string"
      ? { vendorId: dbOrVendorId, facilityId: inputOrFacilityId as string }
      : (inputOrFacilityId as { vendorId: string; facilityId: string })

  const contracts = await loadContractsForVendor(db, vendorId, facilityId)

  const pricingFileBySku = new Map<
    string,
    { unitPrice: number; category: string | null }
  >()
  if (typeof db.pricingFile?.findMany === "function") {
    const rows = await db.pricingFile.findMany({
      where: { vendorId, facilityId },
      select: { vendorItemNo: true, contractPrice: true, category: true },
    })
    for (const p of rows) {
      if (!p.vendorItemNo || p.contractPrice == null) continue
      const sku = normalizeSku(p.vendorItemNo)
      if (!sku) continue
      if (!pricingFileBySku.has(sku)) {
        pricingFileBySku.set(sku, {
          unitPrice: Number(p.contractPrice),
          category: p.category ?? null,
        })
      }
    }
  }

  const pricingByVendorItem = new Map<string, PricingCandidate[]>()
  const activeContractsByVendor = new Map<string, ContractCandidate[]>()
  for (const c of contracts) {
    if (c.expirationDate === null) continue
    if (!isEngineEligibleStatus(c.status)) continue
    if (!c.facilityIds.includes(facilityId)) continue

    const contractCandidate: ContractCandidate = {
      id: c.id,
      effectiveDate: c.effectiveDate,
      expirationDate: c.expirationDate,
    }
    const participatingVendorIds = contractVendorIds(c)
    for (const vid of participatingVendorIds) {
      const byVendor = activeContractsByVendor.get(vid) ?? []
      byVendor.push(contractCandidate)
      activeContractsByVendor.set(vid, byVendor)
    }

    for (const p of c.pricingItems) {
      const pricingCandidate: PricingCandidate = {
        contractId: c.id,
        effectiveStart: c.effectiveDate,
        effectiveEnd: c.expirationDate,
      }
      const skuKey = normalizeSku(p.vendorItemNo)
      if (!skuKey) continue
      const list = pricingByVendorItem.get(skuKey) ?? []
      list.push(pricingCandidate)
      pricingByVendorItem.set(skuKey, list)
    }
  }

  const resolveCtx: ResolveContext = {
    pricingByVendorItem,
    activeContractsByVendor,
    fuzzyVendorMatch: () => null,
  }

  const records = await db.cOGRecord.findMany({
    where: { facilityId, vendorId },
    select: {
      id: true,
      facilityId: true,
      vendorId: true,
      vendorName: true,
      vendorItemNo: true,
      unitCost: true,
      quantity: true,
      transactionDate: true,
      category: true,
      manufacturerNo: true,
      matchStatus: true,
      contractId: true,
      contractPrice: true,
      isOnContract: true,
      savingsAmount: true,
      variancePercent: true,
      uomMismatch: true,
      savingsSuppressedReason: true,
    },
  })

  let onContract = 0
  let priceVariance = 0
  let offContract = 0
  let outOfScope = 0
  let unknownVendor = 0
  let processedSinceLog = 0
  let processedTotal = 0
  const writes: CogEnrichmentWrite[] = []
  const changedContractIds = new Set<string>()
  const catalogPresent = contracts.some((c) => c.pricingItems.length > 0)

  for (const r of records) {
    const cascade = resolveContractForCOG(
      {
        vendorItemNo: r.vendorItemNo,
        vendorId: r.vendorId,
        transactionDate: r.transactionDate,
        vendorName: r.vendorName,
      },
      resolveCtx,
    )

    const result = matchCOGRecordToContract(
      {
        facilityId: r.facilityId,
        vendorId: r.vendorId,
        vendorName: r.vendorName,
        vendorItemNo: r.vendorItemNo,
        unitCost: Number(r.unitCost),
        quantity: r.quantity,
        transactionDate: r.transactionDate,
        category: r.category,
        manufacturerNo: r.manufacturerNo,
      },
      contracts,
    )

    const skuKey = normalizeSku(r.vendorItemNo)
    const pricingFileHit =
      result.status === "off_contract_item" && skuKey
        ? pricingFileBySku.get(skuKey)
        : undefined
    let effectiveResult: MatchResult
    if (pricingFileHit && cascade.contractId) {
      const variancePct =
        pricingFileHit.unitPrice === 0
          ? 0
          : ((Number(r.unitCost) - pricingFileHit.unitPrice) /
              pricingFileHit.unitPrice) *
            100
      effectiveResult =
        Math.abs(variancePct) > PRICE_VARIANCE_THRESHOLD
          ? {
              status: "price_variance",
              contractId: cascade.contractId,
              contractPrice: pricingFileHit.unitPrice,
              variancePercent: variancePct,
              matchedCategory: pricingFileHit.category,
            }
          : {
              status: "on_contract",
              contractId: cascade.contractId,
              contractPrice: pricingFileHit.unitPrice,
              matchedCategory: pricingFileHit.category,
            }
    } else if (
      result.status === "off_contract_item" &&
      !catalogPresent &&
      cascade.contractId !== null &&
      (cascade.mode === "vendorAndDate" || cascade.mode === "fuzzyVendorName")
    ) {
      effectiveResult = {
        status: "on_contract",
        contractId: cascade.contractId,
        contractPrice: 0,
      }
    } else {
      effectiveResult = result
    }

    const cols = enrichCOGRecord(effectiveResult, {
      quantity: r.quantity,
      unitCost: Number(r.unitCost),
    })

    if (effectiveResult !== result && effectiveResult.status === "on_contract") {
      cols.contractPrice = null
      cols.savingsAmount = null
      if (cols.savingsSuppressedReason === "exceeds_spend") {
        cols.savingsSuppressedReason = null
      }
    }

    const matchedCategory =
      (effectiveResult.status === "on_contract" ||
        effectiveResult.status === "price_variance") &&
      (effectiveResult as { matchedCategory?: string | null })
        .matchedCategory
    const shouldFillCategory =
      (r.category == null || r.category === "") &&
      typeof matchedCategory === "string" &&
      matchedCategory.length > 0

    const fillCategory = shouldFillCategory ? matchedCategory : null
    if (fillCategory !== null || enrichmentChanged(r, cols)) {
      writes.push({ id: r.id, ...cols, fillCategory })
      if (r.contractId) changedContractIds.add(r.contractId)
      if (cols.contractId) changedContractIds.add(cols.contractId)
    }

    processedSinceLog++
    processedTotal++
    switch (cols.matchStatus) {
      case "on_contract":
        onContract++
        break
      case "price_variance":
        priceVariance++
        break
      case "off_contract_item":
        offContract++
        break
      case "out_of_scope":
        outOfScope++
        break
      case "unknown_vendor":
        unknownVendor++
        break
    }

    if (processedSinceLog >= 1000) {
      console.info(
        `[recompute] vendor=${vendorId} facility=${facilityId} processed=${processedTotal}/${records.length}`,
      )
      processedSinceLog = 0
    }
  }

  await writeCogEnrichment(db, "cog_record", writes)
  const updated = writes.length
  if (records.length > 0) {
    console.info(
      `[recompute] vendor=${vendorId} facility=${facilityId} done — ${updated} updated (on_contract=${onContract}, price_variance=${priceVariance}, off_contract=${offContract}, out_of_scope=${outOfScope}, unknown_vendor=${unknownVendor})`,
    )
  }

  return {
    total: records.length,
    updated,
    onContract,
    priceVariance,
    offContract,
    outOfScope,
    unknownVendor,
    changedContractIds: [...changedContractIds],
  }
}
