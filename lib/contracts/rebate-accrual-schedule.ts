import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"
import { calculateCumulativeRebate } from "@/lib/rebates/engine/shared/cumulative"
import { calculateMarginalRebate } from "@/lib/rebates/engine/shared/marginal"
import type {
  RebateTier,
  TierBoundaryRule,
} from "@/lib/rebates/engine/types"

export interface AccrualTier {
  spendMin: number
  spendMax: number | null
  rebateValue: number
  fixedRebateAmount?: number | null
}

export interface AccrualPeriodInput {
  periodNumber: number
  projectedSpend: number
}

export interface AccrualPeriodProjection {
  periodNumber: number
  projectedSpend: number
  cumulativeSpend: number
  qualifyingSpend: number
  cumulativeQualifyingSpend: number
  growthBaselineApplied: number
  capApplied: number
  achievedTier: number
  rebateAccrualPercent: number
  projectedRebate: number
}

export type AccrualMethod = "cumulative" | "marginal"
export type AccrualBoundaryRule = "exclusive" | "inclusive"

function toRebateTiers(tiers: AccrualTier[]): RebateTier[] {
  const sorted = [...tiers].sort((a, b) => a.spendMin - b.spendMin)
  return sorted.map((t, idx) => ({
    tierNumber: idx + 1,
    thresholdMin: t.spendMin,
    thresholdMax: t.spendMax,
    rebateValue: t.rebateValue,
    fixedRebateAmount: t.fixedRebateAmount ?? null,
  }))
}

function toEngineBoundary(rule: AccrualBoundaryRule): TierBoundaryRule {
  return rule === "exclusive" ? "EXCLUSIVE" : "INCLUSIVE"
}

export interface AccrualQualifyingSpendOptions {
  spendBaseline?: number | null
  growthOnly?: boolean
  periodCap?: number | null
  periodMonths?: number
}

export function annualizePeriodCap(
  periodCap: number | null | undefined,
  evaluationPeriod: string,
  termYears: number,
): number | null {
  if (periodCap === null || periodCap === undefined) return null
  const cap = Number(periodCap)
  if (!Number.isFinite(cap) || cap < 0) return null
  switch (evaluationPeriod) {
    case "monthly":
      return cap * 12
    case "quarterly":
      return cap * 4
    case "semi_annual":
      return cap * 2
    case "lifetime":
      return termYears > 0 ? cap / termYears : cap
    default:
      return cap
  }
}

export function projectRebateAccrualSchedule(
  input: {
    tiers: AccrualTier[]
    periodProjections: AccrualPeriodInput[]
    method: AccrualMethod
    boundaryRule: AccrualBoundaryRule
  } & AccrualQualifyingSpendOptions,
): AccrualPeriodProjection[] {
  const {
    tiers,
    periodProjections,
    method,
    boundaryRule,
    spendBaseline = null,
    growthOnly = false,
    periodCap = null,
    periodMonths = 12,
  } = input

  if (periodProjections.length === 0) return []

  const rebateTiers = toRebateTiers(tiers)
  const engineBoundary = toEngineBoundary(boundaryRule)

  const baseline = spendBaseline ?? 0
  const proRatedBaseline =
    growthOnly && baseline > 0 ? baseline * (periodMonths / 12) : 0
  const eligibilityCap = periodCap != null && periodCap >= 0 ? periodCap : null

  let cumulativeSpend = 0
  let cumulativeQualifyingSpend = 0
  let priorCumulativeRebate = 0

  const out: AccrualPeriodProjection[] = []

  for (const period of periodProjections) {
    cumulativeSpend += period.projectedSpend

    const cappedSpend =
      eligibilityCap === null
        ? period.projectedSpend
        : Math.min(period.projectedSpend, eligibilityCap)
    const capApplied = period.projectedSpend - cappedSpend
    const qualifyingSpend =
      proRatedBaseline > 0
        ? Math.max(0, cappedSpend - proRatedBaseline)
        : cappedSpend
    const growthBaselineApplied = cappedSpend - qualifyingSpend
    cumulativeQualifyingSpend += qualifyingSpend

    const tier = determineTier(
      cumulativeQualifyingSpend,
      rebateTiers,
      engineBoundary,
    )
    const achievedTier = tier ? tier.tierNumber : 0
    const rebateAccrualPercent = tier ? tier.rebateValue : 0

    let cumulativeRebate: number
    if (method === "cumulative") {
      const result = calculateCumulativeRebate(
        cumulativeQualifyingSpend,
        rebateTiers,
        engineBoundary,
      )
      cumulativeRebate = result.rebate
    } else {
      const result = calculateMarginalRebate(
        cumulativeQualifyingSpend,
        rebateTiers,
        engineBoundary,
      )
      cumulativeRebate = result.totalRebate
    }

    let projectedRebate: number
    if (tier?.fixedRebateAmount != null) {
      projectedRebate = cumulativeRebate
    } else {
      projectedRebate = cumulativeRebate - priorCumulativeRebate
      priorCumulativeRebate = cumulativeRebate
    }

    out.push({
      periodNumber: period.periodNumber,
      projectedSpend: period.projectedSpend,
      cumulativeSpend,
      qualifyingSpend,
      cumulativeQualifyingSpend,
      growthBaselineApplied,
      capApplied,
      achievedTier,
      rebateAccrualPercent,
      projectedRebate,
    })
  }

  return out
}
