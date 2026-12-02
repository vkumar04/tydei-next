export interface ThresholdMetricInputs {
  currentSpend: number
  currentMarketShare: number | null
  complianceRate: number | null
  currentVolume: number | null
}

export function pickThresholdMetric(
  termType: string,
  metrics: ThresholdMetricInputs,
): number {
  switch (termType) {
    case "market_share":
      return metrics.currentMarketShare ?? 0
    case "compliance_rebate":
      return metrics.complianceRate ?? 0
    case "volume_rebate":
    case "rebate_per_use":
    case "capitated_pricing_rebate":
    case "po_rebate":
    case "payment_rebate":
      return metrics.currentVolume ?? 0
    case "spend_rebate":
    case "carve_out":
    case "tie_in":
    default:
      return metrics.currentSpend
  }
}

const NON_SPEND_DOLLAR_THRESHOLD_TERM_TYPES = new Set([
  "market_share",
  "compliance_rebate",
  "volume_rebate",
  "rebate_per_use",
  "capitated_pricing_rebate",
  "po_rebate",
  "payment_rebate",
])

export function isSpendDollarThresholdTermType(termType: string): boolean {
  return !NON_SPEND_DOLLAR_THRESHOLD_TERM_TYPES.has(termType)
}

export function computeTierBarProgress(opts: {
  metric: number
  thresholdMin: number
  thresholdMax: number | null
}): number {
  const { metric, thresholdMin, thresholdMax } = opts
  if (metric < thresholdMin) return 0
  if (thresholdMax == null || metric >= thresholdMax) return 100
  return ((metric - thresholdMin) / (thresholdMax - thresholdMin)) * 100
}

export function hasSpendDollarTierLadder(term: {
  termType: string
  tiers: Array<{ rebateValue: unknown }>
}): boolean {
  return (
    isSpendDollarThresholdTermType(term.termType) &&
    term.termType !== "carve_out" &&
    term.termType !== "tie_in" &&
    term.tiers.length > 0 &&
    term.tiers.some((t) => Number(t.rebateValue) > 0)
  )
}
