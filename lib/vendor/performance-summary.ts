export interface PerformanceSummaryRow {
  id: string
  name: string
  facility: string
  targetSpend: number
  actualSpend: number
  rebateEarned: number
  rateBasisSpend: number
  rateBasisEarned: number
}

export interface PerformanceSummary {
  totalTargetSpend: number
  totalActualSpend: number
  totalRebatesEarned: number
  effectiveRatePct: number
  topContract: PerformanceSummaryRow | null
}

export function summarizeVendorPerformance(
  rows: readonly PerformanceSummaryRow[],
): PerformanceSummary {
  let totalTargetSpend = 0
  let totalActualSpend = 0
  let totalRebatesEarned = 0
  let totalRateBasisSpend = 0
  let totalRateBasisEarned = 0
  let topContract: PerformanceSummaryRow | null = null
  for (const row of rows) {
    totalTargetSpend += row.targetSpend
    totalActualSpend += row.actualSpend
    totalRebatesEarned += row.rebateEarned
    totalRateBasisSpend += row.rateBasisSpend
    totalRateBasisEarned += row.rateBasisEarned
    if (topContract === null || row.rebateEarned > topContract.rebateEarned) {
      topContract = row
    }
  }
  return {
    totalTargetSpend,
    totalActualSpend,
    totalRebatesEarned,
    effectiveRatePct:
      totalRateBasisSpend > 0
        ? Math.min(100, (totalRateBasisEarned / totalRateBasisSpend) * 100)
        : 0,
    topContract,
  }
}

export const PERFORMANCE_SUMMARY_SHARE_LABEL = "Market Share"

export function averageStoredMarketShare(samples: readonly number[]): number {
  if (samples.length === 0) return 0
  return samples.reduce((s, n) => s + n, 0) / samples.length
}
