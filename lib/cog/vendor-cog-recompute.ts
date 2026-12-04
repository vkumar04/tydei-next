import { prisma } from "@/lib/db"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { PRICE_VARIANCE_THRESHOLD } from "@/lib/contracts/match"
import {
  resolveContractForCOG,
  type PricingCandidate,
  type ContractCandidate,
  type ResolveContext,
} from "@/lib/cog/match"
import { contractsOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import {
  UNRESTRICTED_VENDOR_DIVISIONS,
  vendorCogScopedByDivisions,
} from "@/lib/contracts/vendor-cog-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import type { COGMatchStatus } from "@/lib/generated/prisma/client"
import {
  enrichmentChanged,
  writeCogEnrichment,
  type CogEnrichmentWrite,
} from "@/lib/cog/enrichment-write"
import { computeCogSavings, type SavingsSuppressedReason } from "@/lib/cog/savings"
import { isEngineEligibleStatus } from "@/lib/contracts/lifecycle-status"
import { RECOMPUTE_FAILURE_REASON } from "@/lib/contracts/recompute/failure-reason"

export interface VendorCogMatchSummary {
  total: number
  updated: number
  onContract: number
  priceVariance: number
  offContract: number
}

export function vendorCogSkuSource(row: {
  vendorItemNo: string | null
  manufacturerNo: string | null
  inventoryNumber: string | null
}): string | null {
  return row.vendorItemNo || row.manufacturerNo || row.inventoryNumber || null
}

export function classifyVendorCogRow(
  row: {
    vendorItemNo: string | null
    manufacturerNo: string | null
    inventoryNumber: string | null
    vendorName: string | null
    transactionDate: Date
    unitCost: number
    quantity: number
  },
  vendorId: string,
  ctx: ResolveContext,
  priceBySkuContract: Map<string, number>,
  catalogPresent: boolean,
): {
  matchStatus: COGMatchStatus
  isOnContract: boolean
  contractId: string | null
  contractPrice: number | null
  savingsAmount: number | null
  variancePercent: number | null
  uomMismatch: boolean
  savingsSuppressedReason: SavingsSuppressedReason | null
} {
  const skuRaw = vendorCogSkuSource(row)
  const res = resolveContractForCOG(
    {
      vendorItemNo: skuRaw,
      vendorId,
      transactionDate: row.transactionDate,
      vendorName: row.vendorName,
    },
    ctx,
  )
  const offContract = {
    matchStatus: "off_contract_item" as const,
    isOnContract: false,
    contractId: null,
    contractPrice: null,
    savingsAmount: null,
    variancePercent: null,
    uomMismatch: false,
    savingsSuppressedReason: null,
  }
  if (!res.contractId) return offContract

  const sku = normalizeSku(skuRaw)
  const cp = sku ? priceBySkuContract.get(`${res.contractId}::${sku}`) : undefined
  if (cp == null) {
    if (catalogPresent) return offContract
    return {
      matchStatus: "on_contract",
      isOnContract: true,
      contractId: res.contractId,
      contractPrice: null,
      savingsAmount: null,
      variancePercent: null,
      uomMismatch: false,
      savingsSuppressedReason: null,
    }
  }
  const variancePct = cp === 0 ? 0 : ((row.unitCost - cp) / cp) * 100
  const { savingsAmount, uomMismatch, suppressedReason } = computeCogSavings({
    contractPrice: cp,
    unitCost: row.unitCost,
    quantity: row.quantity,
  })
  if (Math.abs(variancePct) > PRICE_VARIANCE_THRESHOLD) {
    return {
      matchStatus: "price_variance",
      isOnContract: true,
      contractId: res.contractId,
      contractPrice: cp,
      savingsAmount,
      variancePercent: Math.round(variancePct * 100) / 100,
      uomMismatch,
      savingsSuppressedReason: suppressedReason,
    }
  }
  return {
    matchStatus: "on_contract",
    isOnContract: true,
    contractId: res.contractId,
    contractPrice: cp,
    savingsAmount,
    variancePercent: null,
    uomMismatch,
    savingsSuppressedReason: suppressedReason,
  }
}

export async function recomputeMatchStatusesForVendorCog(
  vendorId: string,
  divisionIds?: string[],
  options: { undivisionedRowsOnly?: boolean } = {},
): Promise<VendorCogMatchSummary> {
  const contracts = await prisma.contract.findMany({
    where: contractsOwnedByVendor(vendorId, divisionIds),
    select: {
      id: true,
      effectiveDate: true,
      expirationDate: true,
      status: true,
      vendorId: true,
      additionalVendorIds: true,
      pricingItems: { select: { vendorItemNo: true, unitPrice: true } },
    },
  })

  const pricingByVendorItem = new Map<string, PricingCandidate[]>()
  const activeContractsByVendor = new Map<string, ContractCandidate[]>()
  const priceBySkuContract = new Map<string, number>()
  for (const c of contracts) {
    if (c.expirationDate === null) continue
    if (!isEngineEligibleStatus(c.status)) continue
    const candidate: ContractCandidate = {
      id: c.id,
      effectiveDate: c.effectiveDate,
      expirationDate: c.expirationDate,
    }
    for (const vid of contractVendorIds(c)) {
      const list = activeContractsByVendor.get(vid) ?? []
      list.push(candidate)
      activeContractsByVendor.set(vid, list)
    }
    for (const p of c.pricingItems) {
      const sku = normalizeSku(p.vendorItemNo)
      if (!sku) continue
      const list = pricingByVendorItem.get(sku) ?? []
      list.push({
        contractId: c.id,
        effectiveStart: c.effectiveDate,
        effectiveEnd: c.expirationDate,
      })
      pricingByVendorItem.set(sku, list)
      priceBySkuContract.set(`${c.id}::${sku}`, Number(p.unitPrice))
    }
  }
  const ctx: ResolveContext = {
    pricingByVendorItem,
    activeContractsByVendor,
    fuzzyVendorMatch: () => null,
  }
  const catalogPresent = pricingByVendorItem.size > 0

  const records = await prisma.vendorCogRecord.findMany({
    where: options.undivisionedRowsOnly
      ? { AND: [vendorCogScopedByDivisions(vendorId, divisionIds), { vendorDivisionId: null }] }
      : vendorCogScopedByDivisions(vendorId, divisionIds),
    select: {
      id: true,
      vendorItemNo: true,
      manufacturerNo: true,
      inventoryNumber: true,
      vendorName: true,
      transactionDate: true,
      unitCost: true,
      quantity: true,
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
  const writes: CogEnrichmentWrite[] = []

  for (const r of records) {
    const c = classifyVendorCogRow(
      {
        vendorItemNo: r.vendorItemNo,
        manufacturerNo: r.manufacturerNo,
        inventoryNumber: r.inventoryNumber,
        vendorName: r.vendorName,
        transactionDate: r.transactionDate,
        unitCost: Number(r.unitCost),
        quantity: r.quantity,
      },
      vendorId,
      ctx,
      priceBySkuContract,
      catalogPresent,
    )
    if (c.matchStatus === "price_variance") priceVariance++
    else if (c.isOnContract) onContract++
    else offContract++
    if (enrichmentChanged(r, c)) {
      writes.push({ id: r.id, ...c, fillCategory: null })
    }
  }
  await writeCogEnrichment(prisma, "vendor_cog_record", writes)

  return {
    total: records.length,
    updated: writes.length,
    onContract: onContract + priceVariance,
    priceVariance,
    offContract,
  }
}

export async function recomputeVendorCogPerDivision(
  vendorId: string,
  divisionIds: string[] | undefined = UNRESTRICTED_VENDOR_DIVISIONS,
): Promise<VendorCogMatchSummary> {
  const total: VendorCogMatchSummary = {
    total: 0,
    updated: 0,
    onContract: 0,
    priceVariance: 0,
    offContract: 0,
  }
  const add = (s: VendorCogMatchSummary) => {
    total.total += s.total
    total.updated += s.updated
    total.onContract += s.onContract
    total.priceVariance += s.priceVariance
    total.offContract += s.offContract
  }
  const scoped =
    divisionIds === UNRESTRICTED_VENDOR_DIVISIONS
      ? (
          await prisma.vendorDivision.findMany({
            where: { vendorId },
            select: { id: true },
            orderBy: { id: "asc" },
          })
        ).map((d) => d.id)
      : [...new Set(divisionIds)].sort()
  for (const divisionId of scoped) {
    add(await recomputeMatchStatusesForVendorCog(vendorId, [divisionId]))
  }
  if (divisionIds === UNRESTRICTED_VENDOR_DIVISIONS) {
    add(
      await recomputeMatchStatusesForVendorCog(vendorId, UNRESTRICTED_VENDOR_DIVISIONS, {
        undivisionedRowsOnly: true,
      }),
    )
  }
  return total
}

export interface VendorCogRematchFailure {
  step: string
  reason: string
}

export async function rematchVendorCogForVendors(
  vendorIds: Iterable<string>,
  context: { action: string; contractId?: string },
): Promise<VendorCogRematchFailure[]> {
  const failures: VendorCogRematchFailure[] = []
  for (const vendorId of new Set(vendorIds)) {
    try {
      await recomputeVendorCogPerDivision(vendorId)
    } catch (err) {
      console.error(`[${context.action}] vendor COG re-match failed`, err, {
        vendorId,
        contractId: context.contractId,
      })
      failures.push({
        step: `vendor-cog-rematch (vendor ${vendorId})`,
        reason: RECOMPUTE_FAILURE_REASON,
      })
    }
  }
  return failures
}
