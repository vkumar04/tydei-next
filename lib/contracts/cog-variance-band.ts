export type CogVarianceBand =
  | "significant_discount"
  | "minor_discount"
  | "at_contract"
  | "minor_overcharge"
  | "significant_overcharge"

export function cogPriceVarianceBand(
  unitPrice: number,
  contractPrice: number,
): { variancePct: number; band: CogVarianceBand } {
  if (contractPrice <= 0) return { variancePct: 0, band: "at_contract" }
  const variancePct = ((unitPrice - contractPrice) / contractPrice) * 100
  let band: CogVarianceBand
  if (Math.abs(variancePct) < 0.5) band = "at_contract"
  else if (variancePct <= -5) band = "significant_discount"
  else if (variancePct < 0) band = "minor_discount"
  else if (variancePct <= 5) band = "minor_overcharge"
  else band = "significant_overcharge"
  return { variancePct, band }
}

export type SpendTrend = "up" | "down" | "stable"

export function spendTrend(monthlySpend: number[]): {
  changePct: number
  trend: SpendTrend
} {
  if (monthlySpend.length < 6) return { changePct: 0, trend: "stable" }
  const recent = monthlySpend.slice(-3)
  const prior = monthlySpend.slice(-6, -3)
  const recentAvg = recent.reduce((s, v) => s + v, 0) / recent.length
  const priorAvg = prior.reduce((s, v) => s + v, 0) / prior.length
  if (priorAvg <= 0) return { changePct: 0, trend: "stable" }
  const changePct = ((recentAvg - priorAvg) / priorAvg) * 100
  const trend: SpendTrend =
    changePct > 10 ? "up" : changePct < -10 ? "down" : "stable"
  return { changePct, trend }
}
