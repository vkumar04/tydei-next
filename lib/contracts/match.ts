
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { isEngineEligibleStatus } from "@/lib/contracts/lifecycle-status"
import { PRICE_VARIANCE_REVIEW_PCT } from "@/lib/contracts/price-variance"

export const PRICE_VARIANCE_THRESHOLD = PRICE_VARIANCE_REVIEW_PCT

export type CogRecordForMatch = {
  facilityId: string
  vendorId: string | null
  vendorName: string | null
  vendorItemNo: string | null
  manufacturerNo?: string | null
  unitCost: number
  quantity: number
  transactionDate: Date
  category?: string | null
}

export type ContractPricingItemForMatch = {
  vendorItemNo: string
  unitPrice: number
  listPrice: number | null
  category?: string | null
}

export interface ContractTermScopeForMatch {
  appliesTo?: string | null
  categories?: string[]
}

export type ContractForMatch = {
  id: string
  vendorId: string
  additionalVendorIds?: string[]
  status: "active" | "expiring" | "expired" | "draft" | "pending"
  effectiveDate: Date
  expirationDate: Date | null
  facilityIds: string[]
  pricingItems: ContractPricingItemForMatch[]
  referenceNumbers?: string[]
  terms?: ContractTermScopeForMatch[]
}

export type MatchResult =
  | { status: "unknown_vendor" }
  | { status: "off_contract_item"; reason: string }
  | { status: "out_of_scope"; reason: string }
  | {
      status: "on_contract"
      contractId: string
      contractPrice: number
      matchedCategory?: string | null
    }
  | {
      status: "price_variance"
      contractId: string
      contractPrice: number
      variancePercent: number
      matchedCategory?: string | null
    }

export function cogCategoryCoveredByContract(
  cogCategory: string | null,
  terms: readonly ContractTermScopeForMatch[] | undefined,
): boolean {
  if (!terms || terms.length === 0) return true
  const covered = new Set<string>()
  for (const t of terms) {
    const scope = t.appliesTo ?? null
    if (scope !== "specific_category") return true
    for (const c of t.categories ?? []) {
      const key = canonicalizeCategoryName(c)
      if (key) covered.add(key)
    }
  }
  if (covered.size === 0) return true
  if (!cogCategory) return false
  return covered.has(canonicalizeCategoryName(cogCategory))
}

const pricingIndexCache = new WeakMap<
  ContractPricingItemForMatch[],
  { size: number; bySku: Map<string, ContractPricingItemForMatch> }
>()

function findPricingItem(
  items: ContractPricingItemForMatch[],
  skuKey: string,
): ContractPricingItemForMatch | undefined {
  let index = pricingIndexCache.get(items)
  if (!index || index.size !== items.length) {
    const bySku = new Map<string, ContractPricingItemForMatch>()
    for (const p of items) {
      const key = normalizeSku(p.vendorItemNo)
      if (!bySku.has(key)) bySku.set(key, p)
    }
    index = { size: items.length, bySku }
    pricingIndexCache.set(items, index)
  }
  return index.bySku.get(skuKey)
}

function priceResultFor(
  contract: ContractForMatch,
  item: ContractPricingItemForMatch,
  record: CogRecordForMatch,
): MatchResult {
  const variancePercent =
    item.unitPrice === 0
      ? 0
      : ((record.unitCost - item.unitPrice) / item.unitPrice) * 100

  if (Math.abs(variancePercent) > PRICE_VARIANCE_THRESHOLD) {
    return {
      status: "price_variance",
      contractId: contract.id,
      contractPrice: item.unitPrice,
      variancePercent,
      matchedCategory: item.category ?? null,
    }
  }

  return {
    status: "on_contract",
    contractId: contract.id,
    contractPrice: item.unitPrice,
    matchedCategory: item.category ?? null,
  }
}

export function matchCOGRecordToContract(
  record: CogRecordForMatch,
  contracts: ContractForMatch[],
): MatchResult {
  if (!record.vendorId) {
    return { status: "unknown_vendor" }
  }
  const recordVendorId: string = record.vendorId

  const activeContracts = contracts.filter(
    (c) =>
      (c.vendorId === recordVendorId ||
        (c.additionalVendorIds ?? []).includes(recordVendorId)) &&
      isEngineEligibleStatus(c.status),
  )
  if (activeContracts.length === 0) {
    return { status: "off_contract_item", reason: "no active contract for vendor" }
  }

  const inScope = activeContracts.filter((c) =>
    c.facilityIds.includes(record.facilityId),
  )
  if (inScope.length === 0) {
    return { status: "out_of_scope", reason: "no contract covers this facility" }
  }

  const byDate = inScope.filter((c) => {
    const recordMs = record.transactionDate.getTime()
    if (recordMs < c.effectiveDate.getTime()) return false
    if (c.expirationDate && recordMs > c.expirationDate.getTime()) return false
    return true
  })
  if (byDate.length === 0) {
    return { status: "out_of_scope", reason: "no contract covers this date" }
  }

  const byCategory = byDate.filter((c) =>
    cogCategoryCoveredByContract(record.category ?? null, c.terms),
  )
  if (byCategory.length === 0) {
    return {
      status: "out_of_scope",
      reason: "no contract covers this COG row's category",
    }
  }

  const skuKey = normalizeSku(record.vendorItemNo)
  const mfrKey = normalizeSku(record.manufacturerNo)

  if (!skuKey && !mfrKey) {
    return {
      status: "off_contract_item",
      reason:
        "record has no vendorItemNo or manufacturerNo to match against contract pricing",
    }
  }

  if (skuKey) {
    for (const contract of byCategory) {
      const item = findPricingItem(contract.pricingItems, skuKey)
      if (item) return priceResultFor(contract, item, record)
    }
  }

  if (mfrKey) {
    for (const contract of byCategory) {
      const covered = (contract.referenceNumbers ?? []).some(
        (rn) => normalizeSku(rn) === mfrKey,
      )
      if (covered) {
        return {
          status: "on_contract",
          contractId: contract.id,
          contractPrice: record.unitCost,
          matchedCategory: record.category ?? null,
        }
      }
    }
  }

  return {
    status: "off_contract_item",
    reason: "vendor and facility and date match, but item not on any contract",
  }
}
