import type { EarnedRateBasis } from "@/lib/contracts/contract-matched-spend"

export interface FacilityRebateYield extends EarnedRateBasis {
  contractCount: number
}

export const REBATE_YIELD_BASIS_NOTE =
  "Rebates earned YTD ÷ the spend the rebate engine counted in those rebates' pay periods"

export function formatRebateYield(basis: Pick<EarnedRateBasis, "ratePct"> | null | undefined): string {
  const pct = basis?.ratePct
  return pct == null || !Number.isFinite(pct) ? "—" : `${pct.toFixed(2)}%`
}

export function rebateYieldCoverage(
  basis: Pick<FacilityRebateYield, "contractCount"> | null | undefined,
): string | null {
  const n = basis?.contractCount ?? 0
  if (n <= 0) return null
  return `${n} contract${n === 1 ? "" : "s"}`
}
