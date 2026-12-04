import { clamp01, clamp0100 } from "@/lib/math/clamp"
import type { FacilityProspectiveModel } from "./prospective-impact-model"

export const OPPORTUNITY_TARGET_EBITDA_IMPACT_PCT = 0.08
export const OPPORTUNITY_TARGET_MARGIN_POINTS = 2.0

export interface FacilityOpportunityScoreInput {
  model: FacilityProspectiveModel
  targetEbitdaImpactPct?: number
  targetMarginPoints?: number
  vendorConcentrationPct?: number | null
  cashFlowTimingScore?: number | null
  growthAlignmentScore?: number | null
  technologyEnablementScore?: number | null
}

export interface OpportunityScoreComponent {
  key: string
  label: string
  target: string | null
  weight: number
  score: number
  weightedContribution: number
}

export interface FacilityOpportunityScore {
  overall: number
  components: OpportunityScoreComponent[]
}

const WEIGHTS = {
  ebitdaImpact: 30,
  marginImpact: 20,
  cashFlowTiming: 10,
  vendorConcentration: 10,
  growthAlignment: 10,
  technologyEnablement: 5,
} as const

export function computeFacilityOpportunityScore(
  input: FacilityOpportunityScoreInput,
): FacilityOpportunityScore {
  const { model } = input
  const targetEbitda =
    input.targetEbitdaImpactPct ?? OPPORTUNITY_TARGET_EBITDA_IMPACT_PCT
  const targetMargin = input.targetMarginPoints ?? OPPORTUNITY_TARGET_MARGIN_POINTS

  const ebitda = model.current.ebitda
  const ebitdaImpactRatio =
    ebitda > 0 ? model.impact.impactToEbitda / ebitda : 0
  const ebitdaScore = scale01(ebitdaImpactRatio / targetEbitda)

  const marginScore = scale01(model.impact.impactToMarginPoints / targetMargin)

  const raw: RawComponent[] = [
    {
      key: "ebitdaImpact",
      label: "EBITDA Impact",
      target: `+${Math.round(targetEbitda * 1000) / 10}% of EBITDA`,
      weight: WEIGHTS.ebitdaImpact,
      score: ebitdaScore,
    },
    {
      key: "marginImpact",
      label: "Margin Impact",
      target: `+${targetMargin.toFixed(1)} margin pts`,
      weight: WEIGHTS.marginImpact,
      score: marginScore,
    },
  ]
  if (input.cashFlowTimingScore != null) {
    raw.push({
      key: "cashFlowTiming",
      label: "Cash Flow Timing",
      target: null,
      weight: WEIGHTS.cashFlowTiming,
      score: input.cashFlowTimingScore,
    })
  }
  if (input.vendorConcentrationPct != null) {
    raw.push({
      key: "vendorConcentration",
      label: "Vendor Concentration Risk",
      target: null,
      weight: WEIGHTS.vendorConcentration,
      score: scale01(1 - clamp01(input.vendorConcentrationPct)),
    })
  }
  if (input.growthAlignmentScore != null) {
    raw.push({
      key: "growthAlignment",
      label: "Growth Alignment",
      target: null,
      weight: WEIGHTS.growthAlignment,
      score: input.growthAlignmentScore,
    })
  }
  if (input.technologyEnablementScore != null) {
    raw.push({
      key: "technologyEnablement",
      label: "Technology Enablement",
      target: null,
      weight: WEIGHTS.technologyEnablement,
      score: input.technologyEnablementScore,
    })
  }

  const totalWeight = raw.reduce((s, c) => s + c.weight, 0)
  const components = raw.map((c) => mk(c, totalWeight))
  const overall = Math.round(
    components.reduce((s, c) => s + c.weightedContribution, 0),
  )

  return { overall, components }
}

interface RawComponent {
  key: string
  label: string
  target: string | null
  weight: number
  score: number
}

function mk(c: RawComponent, totalWeight: number): OpportunityScoreComponent {
  const s = clamp0100(c.score)
  const share = totalWeight > 0 ? c.weight / totalWeight : 0
  return {
    key: c.key,
    label: c.label,
    target: c.target,
    weight: share * 100,
    score: s,
    weightedContribution: share * s,
  }
}

function scale01(ratio: number): number {
  return clamp0100(clamp01(ratio) * 100)
}
