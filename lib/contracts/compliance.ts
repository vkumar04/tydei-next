export type ComplianceViolation =
  | "off_contract"
  | "expired_contract"
  | "unapproved_item"
  | "price_variance"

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

export const PRICE_VARIANCE_TOLERANCE = 0.05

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

  const contract = dateValid[0]

  if (contract.approvedItems && contract.approvedItems.size > 0) {
    if (!contract.approvedItems.has(purchase.vendorItemNo)) {
      reasons.push("unapproved_item")
    }
  }

  if (isPriceVariance(purchase.unitPrice, contract.priceByItem.get(purchase.vendorItemNo))) {
    reasons.push("price_variance")
  }

  return {
    compliant: reasons.length === 0,
    reasons,
  }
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
