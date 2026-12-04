import { PRICE_VARIANCE_VIOLATION_PCT } from "@/lib/contracts/price-variance"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

export type ComplianceViolation =
  | "off_contract"
  | "expired_contract"
  | "unapproved_item"
  | "price_variance"
  | "uom_review"

export interface CompliancePurchase {
  vendorId: string
  vendorItemNo: string
  unitPrice: number
  purchaseDate: Date
}

export interface ComplianceContract {
  id: string
  vendorId: string
  effectiveDate: Date
  expirationDate: Date
  approvedItems?: Set<string>
  priceByItem: Map<string, number>
}

export interface PurchaseComplianceResult {
  compliant: boolean
  reasons: ComplianceViolation[]
}

export interface ComplianceRateResult {
  totalPurchases: number
  compliantPurchases: number
  compliancePercent: number | null
  violationCounts: Record<ComplianceViolation, number>
}

export const PRICE_VARIANCE_TOLERANCE = PRICE_VARIANCE_VIOLATION_PCT / 100

const normalizedSetCache = new WeakMap<Set<string>, Set<string>>()
const normalizedMapCache = new WeakMap<Map<string, number>, Map<string, number>>()

function normalizedSet(items: Set<string>): Set<string> {
  const cached = normalizedSetCache.get(items)
  if (cached) return cached
  const out = new Set<string>()
  for (const sku of items) {
    const key = normalizeSku(sku)
    if (key) out.add(key)
  }
  normalizedSetCache.set(items, out)
  return out
}

function normalizedMap(prices: Map<string, number>): Map<string, number> {
  const cached = normalizedMapCache.get(prices)
  if (cached) return cached
  const out = new Map<string, number>()
  for (const [sku, price] of prices) {
    const key = normalizeSku(sku)
    if (key && !out.has(key)) out.set(key, price)
  }
  normalizedMapCache.set(prices, out)
  return out
}

export function isPriceVariance(
  unitPrice: number,
  contractPrice: number | null | undefined,
): boolean {
  if (contractPrice === null || contractPrice === undefined || contractPrice <= 0) {
    return false
  }
  return (unitPrice - contractPrice) / contractPrice > PRICE_VARIANCE_TOLERANCE
}

function emptyViolationCounts(): Record<ComplianceViolation, number> {
  return {
    off_contract: 0,
    expired_contract: 0,
    unapproved_item: 0,
    price_variance: 0,
    uom_review: 0,
  }
}

export function evaluatePurchaseCompliance(
  purchase: CompliancePurchase,
  activeContracts: ComplianceContract[],
  _asOf: Date = new Date(),
): PurchaseComplianceResult {
  const reasons: ComplianceViolation[] = []

  const candidates = activeContracts.filter((c) => c.vendorId === purchase.vendorId)
  if (candidates.length === 0) {
    return { compliant: false, reasons: ["off_contract"] }
  }

  const dateValid = candidates.filter(
    (c) =>
      purchase.purchaseDate >= c.effectiveDate &&
      purchase.purchaseDate <= c.expirationDate,
  )
  if (dateValid.length === 0) {
    reasons.push("expired_contract")
    return { compliant: false, reasons }
  }

  const skuKey = normalizeSku(purchase.vendorItemNo)
  const contract =
    dateValid.find(
      (c) =>
        skuKey !== "" &&
        (normalizedMap(c.priceByItem).has(skuKey) ||
          (c.approvedItems !== undefined && normalizedSet(c.approvedItems).has(skuKey))),
    ) ?? dateValid[0]

  if (contract.approvedItems && contract.approvedItems.size > 0) {
    if (!normalizedSet(contract.approvedItems).has(skuKey)) {
      reasons.push("unapproved_item")
    }
  }

  const contractPrice = normalizedMap(contract.priceByItem).get(skuKey)
  if (isPriceVariance(purchase.unitPrice, contractPrice)) {
    reasons.push("price_variance")
  }

  return {
    compliant: reasons.length === 0,
    reasons,
  }
}

export type CogMatchStatusForCompliance =
  | "pending"
  | "on_contract"
  | "off_contract_item"
  | "out_of_scope"
  | "unknown_vendor"
  | "price_variance"

export interface MatchedPurchaseForCompliance {
  matchStatus: CogMatchStatusForCompliance
  variancePercent: number | null
  uomMismatch: boolean
  vendorHasContract: boolean
}

export function complianceFromMatchStatus(
  row: MatchedPurchaseForCompliance,
): PurchaseComplianceResult | null {
  switch (row.matchStatus) {
    case "pending":
      return null
    case "on_contract":
      return { compliant: true, reasons: [] }
    case "price_variance": {
      if (row.uomMismatch) return { compliant: false, reasons: ["uom_review"] }
      const overcharged =
        row.variancePercent !== null &&
        row.variancePercent / 100 > PRICE_VARIANCE_TOLERANCE
      return overcharged
        ? { compliant: false, reasons: ["price_variance"] }
        : { compliant: true, reasons: [] }
    }
    case "off_contract_item":
      return {
        compliant: false,
        reasons: [row.vendorHasContract ? "unapproved_item" : "off_contract"],
      }
    case "unknown_vendor":
      return { compliant: false, reasons: ["off_contract"] }
    case "out_of_scope":
      return { compliant: false, reasons: ["expired_contract"] }
  }
}

export function complianceRatePercent(
  compliant: number,
  total: number,
): number | null {
  if (total <= 0) return null
  return Math.round((compliant / total) * 1000) / 10
}

export function calculateComplianceRate(
  purchases: CompliancePurchase[],
  activeContracts: ComplianceContract[],
  asOf: Date = new Date(),
): ComplianceRateResult {
  if (purchases.length === 0) {
    return {
      totalPurchases: 0,
      compliantPurchases: 0,
      compliancePercent: null,
      violationCounts: emptyViolationCounts(),
    }
  }

  const counts = emptyViolationCounts()
  let compliant = 0

  for (const purchase of purchases) {
    const result = evaluatePurchaseCompliance(purchase, activeContracts, asOf)
    if (result.compliant) compliant++
    for (const reason of result.reasons) counts[reason]++
  }

  return {
    totalPurchases: purchases.length,
    compliantPurchases: compliant,
    compliancePercent: (compliant / purchases.length) * 100,
    violationCounts: counts,
  }
}

export interface MarketShareResult {
  currentMarketShare: number
  commitmentMet: boolean | null
  gap: number | null
}

export function calculateMarketShare(
  vendorSpend: number,
  categoryTotalSpend: number,
  commitmentPercent: number | null | undefined,
): MarketShareResult {
  const currentMarketShare =
    categoryTotalSpend > 0 ? (vendorSpend / categoryTotalSpend) * 100 : 0

  if (commitmentPercent === null || commitmentPercent === undefined) {
    return {
      currentMarketShare,
      commitmentMet: null,
      gap: null,
    }
  }

  const gap = currentMarketShare - commitmentPercent
  return {
    currentMarketShare,
    commitmentMet: gap >= 0,
    gap,
  }
}
