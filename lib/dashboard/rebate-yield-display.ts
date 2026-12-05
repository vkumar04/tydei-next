import type { EarnedRateBasis } from "@/lib/contracts/contract-matched-spend"

export type FacilityRebateYield = EarnedRateBasis

export const REBATE_YIELD_BASIS_NOTE = "Rebates earned YTD ÷ the spend they were paid on"

export const REBATE_YIELD_TOOLTIP =
  "Rebates earned in pay periods that ended this year, divided by the purchases those rebates were paid on in the same pay periods: each contract's vendor spend in its categories, whatever the match status, or the carve-out spend for a contract with only carve-out terms. Spend outside those pay periods is not counted."

export function formatRebateYield(basis: Pick<EarnedRateBasis, "ratePct"> | null | undefined): string {
  const pct = basis?.ratePct
  return pct == null || !Number.isFinite(pct) ? "—" : `${pct.toFixed(2)}%`
}
