import type {
  EvaluationPeriod,
  TermAccrualConfig,
} from "@/lib/contracts/accrual"
import type { TierLike, RebateMethodName } from "@/lib/rebates/calculate"
import { toEngineRebateUnits } from "@/lib/rebates/calculate"
import type { AccrualContract } from "./types"

export function buildTermConfigs(
  termsWithTiers: AccrualContract["terms"],
): TermAccrualConfig[] {
  const termConfigs: TermAccrualConfig[] = termsWithTiers.map((term) => {
    const tiers: TierLike[] = term.tiers.map((t) => {
      const units = toEngineRebateUnits(t.rebateValue, t.rebateType)
      return {
        tierNumber: t.tierNumber,
        tierName: t.tierName ?? null,
        spendMin: Number(t.spendMin),
        spendMax: t.spendMax ? Number(t.spendMax) : null,
        rebateValue: units.rebateValue,
        fixedRebateAmount: units.fixedRebateAmount,
      }
    })
    const evaluationPeriod: EvaluationPeriod =
      term.evaluationPeriod === "monthly" ||
      term.evaluationPeriod === "quarterly" ||
      term.evaluationPeriod === "semi_annual" ||
      term.evaluationPeriod === "lifetime"
        ? term.evaluationPeriod
        : "annual"
    return {
      tiers,
      method: (term.rebateMethod ?? "cumulative") as RebateMethodName,
      evaluationPeriod,
      effectiveStart: term.effectiveStart ?? null,
      effectiveEnd: term.effectiveEnd ?? null,
      spendBaseline:
        term.spendBaseline === null || term.spendBaseline === undefined
          ? null
          : Number(term.spendBaseline),
      baselineType: term.baselineType ?? null,
      growthOnly: term.growthOnly ?? false,
    }
  })
  return termConfigs
}
