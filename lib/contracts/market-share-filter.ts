import { canonicalizeCategoryName } from "./category-canonical"
import { normalizeCategoryKey } from "@/lib/categories/normalize-key"

export interface MarketShareCogRow {
  vendorId: string | null
  category: string | null
  extendedPrice: number | string | { toString(): string } | null
  contractId: string | null
}

export interface MarketShareRow {
  category: string
  vendorSpend: number
  categoryTotal: number
  sharePct: number
  competingVendors: number
  commitmentPct: number | null
}

export interface MarketShareResult {
  rows: MarketShareRow[]
  uncategorizedSpend: number
  totalVendorSpend: number
}

export interface ComputeMarketShareInput {
  rows: MarketShareCogRow[]
  contractCategoryMap: Map<string, string | null>
  vendorId: string | string[]
  commitmentByCategory?: Map<string, number>
  confirmedCategoryMap?: Map<string, string>
  displayCategoryUniverse?: readonly string[]
}

export function effectiveCategoryOf(
  row: MarketShareCogRow,
  contractCategoryMap: Map<string, string | null>,
  confirmedCategoryMap?: Map<string, string>,
): string | null {
  const raw = row.category
    ? row.category
    : row.contractId
      ? (contractCategoryMap.get(row.contractId) ?? null)
      : null
  if (raw == null) return null
  if (confirmedCategoryMap) {
    const mapped = confirmedCategoryMap.get(normalizeCategoryKey(raw))
    if (mapped) return mapped
  }
  return raw
}

function toAmount(price: MarketShareCogRow["extendedPrice"]): number {
  if (price == null) return 0
  if (typeof price === "number") return price
  if (typeof price === "string") return Number(price)
  return Number(price.toString())
}

export function computeCategoryMarketShare(
  input: ComputeMarketShareInput,
): MarketShareResult {
  const {
    rows,
    contractCategoryMap,
    vendorId,
    commitmentByCategory,
    confirmedCategoryMap,
    displayCategoryUniverse,
  } = input
  const displayCanon =
    displayCategoryUniverse && displayCategoryUniverse.length > 0
      ? new Set(displayCategoryUniverse.map((c) => canonicalizeCategoryName(c)))
      : null
  const vendorIdSet = new Set(Array.isArray(vendorId) ? vendorId : [vendorId])

  let totalVendorSpend = 0
  let uncategorizedSpend = 0

  type Bucket = { total: number; byVendor: Map<string, number>; displayName: string }
  const byCategory = new Map<string, Bucket>()

  for (const row of rows) {
    const amount = toAmount(row.extendedPrice)
    if (amount <= 0) continue

    const isVendor = row.vendorId != null && vendorIdSet.has(row.vendorId)
    const cat = effectiveCategoryOf(row, contractCategoryMap, confirmedCategoryMap)

    if (isVendor) {
      totalVendorSpend += amount
      if (!cat) uncategorizedSpend += amount
    }

    if (!cat) continue
    const key = canonicalizeCategoryName(cat)
    if (!key) continue

    const bucket = byCategory.get(key) ?? {
      total: 0,
      byVendor: new Map<string, number>(),
      displayName: cat,
    }
    bucket.total += amount
    if (row.vendorId) {
      bucket.byVendor.set(
        row.vendorId,
        (bucket.byVendor.get(row.vendorId) ?? 0) + amount,
      )
    }
    byCategory.set(key, bucket)
  }

  const result: MarketShareRow[] = []
  for (const [canonKey, bucket] of byCategory.entries()) {
    if (displayCanon && !displayCanon.has(canonKey)) continue
    let vendorSpend = 0
    for (const [vid, amt] of bucket.byVendor) {
      if (vendorIdSet.has(vid)) vendorSpend += amt
    }
    if (vendorSpend <= 0) continue
    result.push({
      category: bucket.displayName,
      vendorSpend,
      categoryTotal: bucket.total,
      sharePct:
        bucket.total > 0
          ? Math.min(100, (vendorSpend / bucket.total) * 100)
          : 0,
      competingVendors: bucket.byVendor.size,
      commitmentPct:
        commitmentByCategory?.get(bucket.displayName) ??
        commitmentByCategory?.get(canonicalizeCategoryName(bucket.displayName)) ??
        null,
    })
  }

  result.sort((a, b) => b.categoryTotal - a.categoryTotal)
  return { rows: result, uncategorizedSpend, totalVendorSpend }
}

export interface MarketShareSummary {
  vendorSpend: number
  marketSpend: number
  sharePct: number
}

export function summarizeMarketShare(
  rows: readonly Pick<MarketShareRow, "vendorSpend" | "categoryTotal">[],
): MarketShareSummary {
  let vendorSpend = 0
  let marketSpend = 0
  for (const r of rows) {
    vendorSpend += r.vendorSpend
    marketSpend += r.categoryTotal
  }
  return {
    vendorSpend,
    marketSpend,
    sharePct: marketSpend > 0 ? Math.min(100, (vendorSpend / marketSpend) * 100) : 0,
  }
}

export type MarketShareTrend = "up" | "down" | "flat"

export const MARKET_SHARE_TREND_DEADBAND_PP = 0.5

export function marketShareTrend(
  currentPct: number,
  priorPct: number | null,
): MarketShareTrend | null {
  if (priorPct === null) return null
  const delta = currentPct - priorPct
  if (delta > MARKET_SHARE_TREND_DEADBAND_PP) return "up"
  if (delta < -MARKET_SHARE_TREND_DEADBAND_PP) return "down"
  return "flat"
}
