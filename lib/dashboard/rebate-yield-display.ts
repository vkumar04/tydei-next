import type { EarnedRateBasis } from "@/lib/contracts/contract-matched-spend"

export type FacilityRebateYield = EarnedRateBasis

export const REBATE_YIELD_BASIS_NOTE = "Rebates earned YTD ÷ on-contract spend YTD"

export function formatRebateYield(basis: Pick<EarnedRateBasis, "ratePct"> | null | undefined): string {
  const pct = basis?.ratePct
  return pct == null || !Number.isFinite(pct) ? "—" : `${pct.toFixed(2)}%`
}
