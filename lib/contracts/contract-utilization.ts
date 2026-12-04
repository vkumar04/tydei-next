import type { RebateUtilizationResult } from "@/lib/contracts/performance"
import { payableRebateAtSpend } from "@/lib/contracts/open-period-payable"
import type { TierLike } from "@/lib/rebates/calculate"
import { prorateTierLikes } from "@/lib/contracts/accrual"
import { summarizeRebateUtilization } from "@/lib/rebate-optimizer/what-if"
import {
  toDisplayRebateValue,
  isPercentRebateType,
} from "@/lib/contracts/rebate-value-normalize"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { spendBasisForCaller } from "@/lib/contracts/accrual-spend-filter"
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
  tiers: readonly TierLike[]
  method: "cumulative" | "marginal"
  tierSpend: number
  share: number
  projected: number
}): RebateUtilizationResult {
  const tiers = input.tiers.map((t) => ({
    tierNumber: t.tierNumber,
    spendMin: Number(t.spendMin),
    rebateValue: Number(t.rebateValue),
    fixedRebateAmount:
      t.fixedRebateAmount === null || t.fixedRebateAmount === undefined
        ? null
        : Number(t.fixedRebateAmount),
  }))
  const topTierThreshold = tiers.reduce((max, t) => Math.max(max, t.spendMin), 0)
  const summary = summarizeRebateUtilization([
    {
      currentRebate: input.projected,
      currentSpend: input.tierSpend,
      topTierThreshold,
      whatIf: { tiers, method: input.method, share: input.share },
    },
  ])
  return {
    actualRebate: summary.actualRebate,
    maxPossibleRebate: summary.maxPossibleRebate,
    utilizationPct: summary.utilizationPct,
    missedRebate: summary.missedRebate,
    additionalSpendForMaxTier: summary.spendToReachCeiling,
  }
}

export function closedPeriodUtilization(input: {
  tiers: TierLike[]
  method: "cumulative" | "marginal"
  tierSpend: number
  share: number
}): RebateUtilizationResult {
  return payableOpenPeriodUtilization({
    ...input,
    projected: payableRebateAtSpend(input).payable,
  })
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

  const projection = await loadContractOpenPeriodProjection(
    contract,
    facilityId,
    today,
    spendBasisForCaller(facilityId),
  )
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
      ? closedPeriodUtilization({
          tiers: prorateTierLikes(tiers, lastClosed.coverage),
          method: rebateMethod,
          tierSpend: lastClosed.tierSpend,
          share: lastClosed.share,
        })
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
        tiers,
        method: rebateMethod,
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
