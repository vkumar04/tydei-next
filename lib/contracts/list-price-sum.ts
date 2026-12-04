export const LIST_PRICE_SUM_HINT_LABEL = "Sum of list prices - not a contract value"

export function sumListPrices(items: readonly { unitPrice: number | null | undefined }[]): number {
  return items.reduce((sum, i) => sum + Math.max(0, Number(i.unitPrice ?? 0) || 0), 0)
}

export function listPriceSumHint(total: number): string | null {
  if (!(total > 0)) return null
  const formatted = total.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  })
  return `${LIST_PRICE_SUM_HINT_LABEL}: ${formatted}`
}
