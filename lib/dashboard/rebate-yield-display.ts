import type { EarnedRateBasis } from "@/lib/contracts/contract-matched-spend"

export const REBATE_YIELD_BASIS_NOTE =
  "Rebates earned YTD ÷ matched spend in those rebates' pay periods"

export function formatRebateYield(basis: Pick<EarnedRateBasis, "ratePct"> | null | undefined): string {
  const pct = basis?.ratePct
  return pct == null || !Number.isFinite(pct) ? "—" : `${pct.toFixed(2)}%`
}
