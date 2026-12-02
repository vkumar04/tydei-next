import type {
  PriceReductionLineResult,
  PurchaseRecord,
  RebateTier,
} from "../types"

export function computePriceReductionLines(
  purchases: PurchaseRecord[],
  tier: RebateTier,
): PriceReductionLineResult[] {
  return purchases.map((purchase) => {
    const originalUnitPrice = purchase.unitPrice
    let effectiveUnitPrice = originalUnitPrice

    if (tier.reducedPrice != null) {
      effectiveUnitPrice = tier.reducedPrice
    } else if (tier.priceReductionPercent != null) {
      effectiveUnitPrice = originalUnitPrice * (1 - tier.priceReductionPercent)
    }

    const totalLineReduction =
      (originalUnitPrice - effectiveUnitPrice) * purchase.quantity

    return {
      referenceNumber: purchase.referenceNumber,
      purchaseDate: purchase.purchaseDate,
      quantity: purchase.quantity,
      originalUnitPrice,
      effectiveUnitPrice,
      totalLineReduction,
    }
  })
}
