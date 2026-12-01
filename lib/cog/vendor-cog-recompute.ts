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
import { vendorCogScopedByDivisions } from "@/lib/contracts/vendor-cog-scope"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import type { COGMatchStatus, Prisma } from "@/lib/generated/prisma/client"
import { computeCogSavings } from "@/lib/cog/savings"
import { isEngineEligibleStatus } from "@/lib/contracts/lifecycle-status"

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
    }
  }
  const variancePct = cp === 0 ? 0 : ((row.unitCost - cp) / cp) * 100
  const { savingsAmount, uomMismatch } = computeCogSavings({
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
  }
}

export async function recomputeMatchStatusesForVendorCog(
  vendorId: string,
  divisionIds?: string[],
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
    where: vendorCogScopedByDivisions(vendorId, divisionIds),
    select: {
      id: true,
      vendorItemNo: true,
      manufacturerNo: true,
      inventoryNumber: true,
      vendorName: true,
      transactionDate: true,
      unitCost: true,
      quantity: true,
    },
  })

  let onContract = 0
  let priceVariance = 0
  let offContract = 0
  let updated = 0
  const BATCH_SIZE = 500
  const pending: Prisma.PrismaPromise<unknown>[] = []
  const flush = async () => {
    if (pending.length === 0) return
    await Promise.all(pending)
    pending.length = 0
  }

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
    pending.push(
      prisma.vendorCogRecord.update({
        where: { id: r.id },
        data: {
          matchStatus: c.matchStatus,
          isOnContract: c.isOnContract,
          contractId: c.contractId,
          contractPrice: c.contractPrice,
          savingsAmount: c.savingsAmount,
          variancePercent: c.variancePercent,
          uomMismatch: c.uomMismatch,
        },
      }),
    )
    updated++
    if (pending.length >= BATCH_SIZE) await flush()
  }
  await flush()

  return {
    total: records.length,
    updated,
    onContract: onContract + priceVariance,
    priceVariance,
    offContract,
  }
}
