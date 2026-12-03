import {
  calculateRebateUtilization,
  type RebateUtilizationResult,
} from "@/lib/contracts/performance"
import type { TierLike } from "@/lib/rebates/calculate"
import { payableTierRebate, prorateTierLikes } from "@/lib/contracts/accrual"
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
  paidShare: number
}

export function payableOpenPeriodUtilization(input: {
  gross: RebateUtilizationResult
  tiers: readonly TierLike[]
  tierSpend: number
  share: number
  projected: number
}): RebateUtilizationResult {
  const top = [...input.tiers].sort((a, b) => Number(a.spendMin) - Number(b.spendMin)).at(-1)
  const ceiling = top
    ? payableTierRebate({
        earned: input.gross.maxPossibleRebate,
        tiers: input.tiers,
        method: "cumulative",
        tierSpend: input.tierSpend,
        tierAchieved: top.tierNumber,
        share: input.share,
      })
    : 0
  const actualRebate = input.projected
  const maxPossibleRebate = Math.max(actualRebate, ceiling)
  return {
    actualRebate,
    maxPossibleRebate,
    utilizationPct: maxPossibleRebate > 0 ? (actualRebate / maxPossibleRebate) * 100 : 0,
    missedRebate: Math.max(0, maxPossibleRebate - actualRebate),
    additionalSpendForMaxTier: input.gross.additionalSpendForMaxTier,
  }
}

export async function computeContractUtilization(
  contract: AccrualContract,
  facilityId: string | null,
  today: Date,
): Promise<{
  utilization: ContractUtilization | null
  actualSpend: number
  lastClosedUtilizationPct: number | null
}> {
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
  if (!effectiveTerm) return { utilization: null, actualSpend: 0, lastClosedUtilizationPct: null }

  const projection = await loadContractOpenPeriodProjection(contract, facilityId, today)
  const openState = openPeriodTermState(projection, effectiveTerm.id)
  const lastClosed =
    projection.lastClosed?.find((p) => p.termId === effectiveTerm.id) ?? null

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
  const rebateMethod = (effectiveTerm.rebateMethod ?? "cumulative") as
    | "cumulative"
    | "marginal"
  const closedUtilization =
    lastClosed && tiers.length > 0
      ? calculateRebateUtilization(
          lastClosed.tierSpend,
          prorateTierLikes(tiers, lastClosed.coverage),
          rebateMethod,
        )
      : null
  const lastClosedUtilizationPct =
    closedUtilization && closedUtilization.maxPossibleRebate > 0
      ? closedUtilization.utilizationPct
      : null

  if (!openState) return { utilization: null, actualSpend: 0, lastClosedUtilizationPct }
  const actualSpend = openState.tierSpend
  if (tiers.length === 0) return { utilization: null, actualSpend, lastClosedUtilizationPct }
  const basis: UtilizationBasis = {
    kind: "open_period",
    evaluationPeriod: effectiveTerm.evaluationPeriod ?? "annual",
    periodStart: openState.periodStart,
    periodEnd: openState.periodEnd,
  }

  return {
    utilization: {
      ...payableOpenPeriodUtilization({
        gross: calculateRebateUtilization(actualSpend, tiers, rebateMethod),
        tiers,
        tierSpend: actualSpend,
        share: openState.share,
        projected: openState.projected,
      }),
      rebateMethod,
      tierCount: tiers.length,
      basis,
      termId: effectiveTerm.id,
      paidShare: openState.share,
    },
    actualSpend,
    lastClosedUtilizationPct,
  }
}
