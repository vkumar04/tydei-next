export interface MinAnnualShortfallResult {
  floor: number | null
  spend: number
  gap: number
  met: boolean
}

export function computeMinAnnualShortfall(
  rolling12Spend: number,
  minAnnualPurchase: number | null,
): MinAnnualShortfallResult {
  if (minAnnualPurchase == null || minAnnualPurchase <= 0) {
    return { floor: null, spend: rolling12Spend, gap: 0, met: true }
  }
  const gap = Math.max(minAnnualPurchase - rolling12Spend, 0)
  return {
    floor: minAnnualPurchase,
    spend: rolling12Spend,
    gap,
    met: gap === 0,
  }
}
