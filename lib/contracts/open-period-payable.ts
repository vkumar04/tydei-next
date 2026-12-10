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

export interface TermTierPeriod {
  termId: string
  periodStart: string
  periodEnd: string
  tierSpend: number
  tierAchieved: number
  open: boolean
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

export function addsPayableRebate(additional: number): boolean {
  return Number.isFinite(additional) && Math.round(additional * 100) > 0
}

export interface PayableTierCandidate<T> {
  tier: T
  threshold: number
  payable: number
}

export interface TierDip<T> {
  tier: T
  threshold: number
  bandEnd: number
  payable: number
  shortfall: number
}

export interface PayableTierTarget<T> {
  target: PayableTierCandidate<T> | null
  payableStep: boolean
  dip: TierDip<T> | null
}

export function pickPayableTierTarget<T>(
  candidates: readonly PayableTierCandidate<T>[],
  currentPayable: number,
): PayableTierTarget<T> {
  const index = candidates.findIndex((c) => addsPayableRebate(c.payable - currentPayable))
  if (index < 0) return { target: candidates[0] ?? null, payableStep: false, dip: null }
  let dip: TierDip<T> | null = null
  for (let i = 0; i < index; i++) {
    const skipped = candidates[i]!
    const shortfall = currentPayable - skipped.payable
    if (!addsPayableRebate(shortfall)) continue
    if (dip === null || shortfall > dip.shortfall) {
      dip = { ...skipped, bandEnd: candidates[i + 1]!.threshold, shortfall }
    }
  }
  return { target: candidates[index]!, payableStep: true, dip }
}

export interface OpenPeriodTierDip {
  tierNumber: number
  threshold: number
  bandEnd: number
  payable: number
  shortfall: number
}

export interface OpenPeriodTierStep {
  currentTier: number
  currentPayable: number
  nextTier: TierLike | null
  spendGap: number
  payableAtNext: number
  additional: number
  dip: OpenPeriodTierDip | null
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
  const candidates = [...tiers]
    .sort((a, b) => Number(a.spendMin) - Number(b.spendMin))
    .filter((t) => Number(t.spendMin) > state.tierSpend)
    .map((tier) => ({
      tier,
      threshold: Number(tier.spendMin),
      payable: payableRebateAtSpend({
        tierSpend: Number(tier.spendMin),
        tiers,
        method,
        share: state.share,
      }).payable,
    }))
  const { target, dip } = pickPayableTierTarget(candidates, current.payable)
  if (!target) {
    return {
      currentTier: current.tierAchieved,
      currentPayable: current.payable,
      nextTier: null,
      spendGap: 0,
      payableAtNext: current.payable,
      additional: 0,
      dip: null,
    }
  }
  return {
    currentTier: current.tierAchieved,
    currentPayable: current.payable,
    nextTier: target.tier,
    spendGap: target.threshold - state.tierSpend,
    payableAtNext: target.payable,
    additional: Math.max(0, target.payable - current.payable),
    dip: dip
      ? {
          tierNumber: dip.tier.tierNumber,
          threshold: dip.threshold,
          bandEnd: dip.bandEnd,
          payable: dip.payable,
          shortfall: dip.shortfall,
        }
      : null,
  }
}
