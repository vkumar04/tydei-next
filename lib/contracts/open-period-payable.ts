import { payableTierRebate } from "@/lib/contracts/accrual"
import {
  calculateCumulative,
  calculateMarginal,
  type RebateMethodName,
  type TierLike,
} from "@/lib/rebates/calculate"

export interface OpenPeriodTermProjection {
  termId: string
  periodStart: string
  periodEnd: string
  qualifyingSpend: number
  payingSpend: number
  tierSpend: number
  share: number
  tierAchieved: number
  rebatePercent: number
  projected: number
  latestSpendDate: string | null
}

export interface ClosedPeriodTermSpend {
  termId: string
  periodStart: string
  periodEnd: string
  tierSpend: number
  coverage: number
  share: number
}

export interface PayableAtSpend {
  earned: number
  payable: number
  tierAchieved: number
  rebatePercent: number
}

export function payableRebateAtSpend(input: {
  tierSpend: number
  tiers: TierLike[]
  method: RebateMethodName
  share: number
}): PayableAtSpend {
  const res =
    input.method === "marginal"
      ? calculateMarginal(input.tierSpend, input.tiers)
      : calculateCumulative(input.tierSpend, input.tiers)
  return {
    earned: res.rebateEarned,
    payable: payableTierRebate({
      earned: res.rebateEarned,
      tiers: input.tiers,
      method: input.method,
      tierSpend: input.tierSpend,
      tierAchieved: res.tierAchieved,
      share: input.share,
    }),
    tierAchieved: res.tierAchieved,
    rebatePercent: res.rebatePercent,
  }
}

export interface OpenPeriodTierStep {
  currentTier: number
  currentPayable: number
  nextTier: TierLike | null
  spendGap: number
  payableAtNext: number
  additional: number
}

export function openPeriodTierStep(
  state: Pick<OpenPeriodTermProjection, "tierSpend" | "share">,
  tiers: TierLike[],
  method: RebateMethodName,
): OpenPeriodTierStep {
  const current = payableRebateAtSpend({
    tierSpend: state.tierSpend,
    tiers,
    method,
    share: state.share,
  })
  const next =
    [...tiers]
      .sort((a, b) => Number(a.spendMin) - Number(b.spendMin))
      .find((t) => Number(t.spendMin) > state.tierSpend) ?? null
  if (!next) {
    return {
      currentTier: current.tierAchieved,
      currentPayable: current.payable,
      nextTier: null,
      spendGap: 0,
      payableAtNext: current.payable,
      additional: 0,
    }
  }
  const atNext = payableRebateAtSpend({
    tierSpend: Number(next.spendMin),
    tiers,
    method,
    share: state.share,
  })
  return {
    currentTier: current.tierAchieved,
    currentPayable: current.payable,
    nextTier: next,
    spendGap: Number(next.spendMin) - state.tierSpend,
    payableAtNext: atNext.payable,
    additional: Math.max(0, atNext.payable - current.payable),
  }
}
