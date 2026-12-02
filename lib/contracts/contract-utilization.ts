import {
  calculateRebateUtilization,
  type RebateUtilizationResult,
} from "@/lib/contracts/performance"
import type { TierLike } from "@/lib/rebates/calculate"
import {
  toDisplayRebateValue,
  isPercentRebateType,
} from "@/lib/contracts/rebate-value-normalize"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import {
  loadContractOpenPeriodProjection,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import type { UtilizationBasis } from "@/lib/contracts/term-tier-basis"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

export type ContractUtilization = RebateUtilizationResult & {
  rebateMethod: "cumulative" | "marginal"
  tierCount: number
  basis: UtilizationBasis
  termId: string
}

export async function computeContractUtilization(
  contract: AccrualContract,
  facilityId: string,
  today: Date,
): Promise<{ utilization: ContractUtilization | null; actualSpend: number }> {
  const spendTerms = contract.terms.filter((t) => hasSpendDollarTierLadder(t))
  const effectiveTerm =
    spendTerms.find(
      (t) =>
        t.tiers.length > 1 &&
        (!t.effectiveStart || t.effectiveStart <= today) &&
        (!t.effectiveEnd || t.effectiveEnd >= today),
    ) ??
    spendTerms.find((t) => t.tiers.length > 1) ??
    spendTerms[0]
  if (!effectiveTerm) return { utilization: null, actualSpend: 0 }

  const openState = openPeriodTermState(
    await loadContractOpenPeriodProjection(contract, facilityId, today),
    effectiveTerm.id,
  )
  if (!openState) return { utilization: null, actualSpend: 0 }

  const basis: UtilizationBasis = {
    kind: "open_period",
    evaluationPeriod: effectiveTerm.evaluationPeriod ?? "annual",
    periodStart: openState.periodStart,
    periodEnd: openState.periodEnd,
  }
  const actualSpend = openState.tierSpend

  const tiers: TierLike[] = effectiveTerm.tiers.map((t) => {
    const isPercent = isPercentRebateType(t.rebateType)
    const isFixedRebate = t.rebateType === "fixed_rebate"
    return {
      tierNumber: t.tierNumber,
      tierName: t.tierName ?? null,
      spendMin: Number(t.spendMin),
      spendMax: t.spendMax != null ? Number(t.spendMax) : null,
      rebateValue: isPercent
        ? toDisplayRebateValue(t.rebateType, Number(t.rebateValue))
        : 0,
      fixedRebateAmount: isFixedRebate ? Number(t.rebateValue) : null,
    }
  })
  if (tiers.length === 0) return { utilization: null, actualSpend }
  const rebateMethod = (effectiveTerm.rebateMethod ?? "cumulative") as
    | "cumulative"
    | "marginal"

  return {
    utilization: {
      ...calculateRebateUtilization(actualSpend, tiers, rebateMethod),
      rebateMethod,
      tierCount: tiers.length,
      basis,
      termId: effectiveTerm.id,
    },
    actualSpend,
  }
}
