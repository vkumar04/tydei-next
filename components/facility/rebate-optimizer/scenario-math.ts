import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer-engine"
import { whatIfPayableAtSpend } from "@/lib/rebate-optimizer/what-if"

export interface ScenarioEvaluation {
  projectedSpend: number
  spendDelta: number
  projectedTierNumber: number | null
  projectedRate: number
  projectedRebate: number
  currentRebate: number
  rebateDelta: number
  reachesNextTier: boolean
  gapToNextTier: number
}

export function evaluateScenario(
  opp: RebateOpportunity,
  projectedSpend: number,
): ScenarioEvaluation {
  const safeSpend = Number.isFinite(projectedSpend) && projectedSpend >= 0
    ? projectedSpend
    : 0

  const reachesNextTier = safeSpend >= opp.nextTierThreshold
  const projected = whatIfPayableAtSpend(opp.whatIf, safeSpend)
  const current = whatIfPayableAtSpend(opp.whatIf, opp.currentSpend)
  const projectedTierNumber =
    projected.tierAchieved > 0 ? projected.tierAchieved : opp.currentTierNumber
  const projectedRebate = projected.payable
  const currentRebate = current.payable
  const rebateDelta = Math.max(0, projectedRebate - currentRebate)
  const spendDelta = Math.max(0, safeSpend - opp.currentSpend)
  const gapToNextTier = reachesNextTier
    ? 0
    : Math.max(0, opp.nextTierThreshold - safeSpend)

  return {
    projectedSpend: safeSpend,
    spendDelta,
    projectedTierNumber,
    projectedRate: projected.rebatePercent,
    projectedRebate,
    currentRebate,
    rebateDelta,
    reachesNextTier,
    gapToNextTier,
  }
}

export interface SensitivityPoint {
  spend: number
  rebate: number
  isBreakpoint: boolean
  tierNumber: number | null
}

export function buildSensitivitySeries(
  opp: RebateOpportunity,
  sampleCount = 40,
): SensitivityPoint[] {
  const maxSpend = Math.max(opp.nextTierThreshold * 1.5, opp.currentSpend * 1.25)
  const thresholds = new Set<number>([0, opp.nextTierThreshold, maxSpend])

  const points: SensitivityPoint[] = []
  const step = maxSpend / sampleCount

  for (let i = 0; i <= sampleCount; i++) {
    const spend = i * step
    const { projectedRebate, projectedTierNumber } = evaluateScenario(opp, spend)
    points.push({
      spend,
      rebate: projectedRebate,
      isBreakpoint: thresholds.has(spend),
      tierNumber: projectedTierNumber,
    })
  }

  for (const threshold of thresholds) {
    if (threshold <= 0) continue
    const exists = points.some((p) => Math.abs(p.spend - threshold) < 0.5)
    if (exists) continue
    const { projectedRebate, projectedTierNumber } = evaluateScenario(
      opp,
      threshold,
    )
    points.push({
      spend: threshold,
      rebate: projectedRebate,
      isBreakpoint: true,
      tierNumber: projectedTierNumber,
    })
  }

  points.sort((a, b) => a.spend - b.spend)
  return points
}
