import { resolveTierBy } from "@/lib/rebates/engine/shared/determine-tier"
import { pickThresholdMetric } from "@/lib/contracts/tier-metric"

export interface TermTierState {
  tierSpend: number
  tierAchieved: number
}

export interface TermTierBasis {
  tierSpend: number
  currentTierNumber: number
  growthBaselineApplied: number
}

export function termTierBasis(input: {
  term: {
    termType: string
    tiers: readonly { tierNumber: number; spendMin: unknown }[]
  }
  effectiveSpend: number
  tierState?: TermTierState | null
  currentMarketShare?: number | null
  complianceRate?: number | null
}): TermTierBasis {
  const tierSpend = input.tierState ? input.tierState.tierSpend : input.effectiveSpend
  const growthBaselineApplied = Math.max(0, input.effectiveSpend - tierSpend)
  if (input.tierState) {
    return { tierSpend, currentTierNumber: input.tierState.tierAchieved, growthBaselineApplied }
  }
  const metric = pickThresholdMetric(input.term.termType, {
    currentSpend: tierSpend,
    currentMarketShare: input.currentMarketShare ?? null,
    complianceRate: input.complianceRate ?? null,
    currentVolume: null,
  })
  const sorted = [...input.term.tiers].sort((a, b) => Number(a.spendMin) - Number(b.spendMin))
  const currentTierNumber =
    resolveTierBy(metric, sorted, (t) => Number(t.spendMin), "EXCLUSIVE")?.tierNumber ?? 0
  return { tierSpend, currentTierNumber, growthBaselineApplied }
}

export interface UtilizationBasis {
  kind: "open_period"
  evaluationPeriod: string
  periodStart: string
  periodEnd: string
}

export function utilizationPaidShareNote(paidShare: number): string | null {
  if (!Number.isFinite(paidShare) || paidShare >= 1) return null
  if (paidShare <= 0) {
    return "All spend in scope this period is on carve-out items, which earn under the carve-out term. It counts toward the tier thresholds, but the tier ladder pays $0 on it."
  }
  return `${(paidShare * 100).toFixed(1)}% of spend in scope this period pays on the tier ladder. Carve-out items count toward the tier thresholds and earn under the carve-out term.`
}
