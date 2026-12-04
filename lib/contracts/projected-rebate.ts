import {
  computeRebateFromPrismaTiers,
  type PrismaTierLike,
  type RebateMethodName,
} from "@/lib/rebates/calculate"

export interface RunRateProjectionTerm {
  rebateMethod?: string | null
  tiers: readonly PrismaTierLike[]
}

export function projectedRunRateRebate(
  terms: readonly RunRateProjectionTerm[] | null | undefined,
  rolling12Spend: number,
): number | null {
  const term = (terms ?? []).find((t) => t.tiers.length > 0)
  if (!term) return null
  const method: RebateMethodName = term.rebateMethod === "marginal" ? "marginal" : "cumulative"
  const spend = Number.isFinite(rolling12Spend) ? Math.max(0, rolling12Spend) : 0
  const projected = computeRebateFromPrismaTiers(spend, term.tiers, { method }).rebateEarned
  return projected > 0 ? Math.round(projected * 100) / 100 : null
}
