import { formatCurrency } from "@/lib/formatting"
import type { TierProgressResult, TierProgressTierInfo } from "@/lib/contracts/tier-progress"

export interface CommitmentProgressView {
  mode: "baseline" | "next_tier" | "top"
  barPct: number
  headline: string
  spendCaption: string | null
  currentLabel: string | null
}

function tierLabel(tier: TierProgressTierInfo): string {
  return tier.tierName ?? `Tier ${tier.tierNumber}`
}

export function commitmentSpendPeriodLabel(input: {
  openWindow: boolean
  evaluationPeriod: string | null | undefined
}): string {
  if (!input.openWindow) return "in the last 12 months"
  return input.evaluationPeriod === "lifetime" ? "to date" : "this period"
}

export function commitmentProgressView(input: {
  tierSpend: number
  periodLabel: string
  tierProgress: TierProgressResult
}): CommitmentProgressView {
  const { tierSpend, periodLabel, tierProgress } = input
  const { currentTier, nextTier } = tierProgress
  const pct = Math.round(tierProgress.progressPercent)
  if (!currentTier) {
    const first = nextTier
    return {
      mode: "baseline",
      barPct: pct,
      headline: "Spend Progress to Baseline",
      spendCaption: first
        ? `${formatCurrency(tierSpend)} of ${formatCurrency(first.spendMin)} ${periodLabel} to unlock the first rebate tier (${tierLabel(first)})`
        : null,
      currentLabel: null,
    }
  }
  if (!nextTier) {
    return {
      mode: "top",
      barPct: 100,
      headline: "Past baseline · Top Tier Achieved",
      spendCaption: null,
      currentLabel: tierLabel(currentTier),
    }
  }
  const nextLabel = tierLabel(nextTier)
  return {
    mode: "next_tier",
    barPct: pct,
    headline: `Past baseline · ${pct}% to ${nextLabel}`,
    spendCaption: `${formatCurrency(tierSpend)} of ${formatCurrency(nextTier.spendMin)} ${periodLabel} to unlock ${nextLabel}`,
    currentLabel: tierLabel(currentTier),
  }
}
