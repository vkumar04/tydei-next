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

const OPEN_PERIOD_UTILIZATION_PERIODS = new Set(["monthly", "quarterly", "semi_annual"])

export function usesOpenPeriodUtilization(evaluationPeriod: string | null | undefined): boolean {
  return evaluationPeriod != null && OPEN_PERIOD_UTILIZATION_PERIODS.has(evaluationPeriod)
}

export type UtilizationBasis =
  | {
      kind: "open_period"
      evaluationPeriod: string
      periodStart: string
      periodEnd: string
    }
  | { kind: "trailing_12" }
