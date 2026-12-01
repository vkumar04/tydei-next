export interface PerformanceSummaryRow {
  id: string
  name: string
  facility: string
  targetSpend: number
  actualSpend: number
  rebateEarned: number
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
  let topContract: PerformanceSummaryRow | null = null
  for (const row of rows) {
    totalTargetSpend += row.targetSpend
    totalActualSpend += row.actualSpend
    totalRebatesEarned += row.rebateEarned
    if (topContract === null || row.rebateEarned > topContract.rebateEarned) {
      topContract = row
    }
  }
  return {
    totalTargetSpend,
    totalActualSpend,
    totalRebatesEarned,
    effectiveRatePct:
      totalActualSpend > 0 ? (totalRebatesEarned / totalActualSpend) * 100 : 0,
    topContract,
  }
}
