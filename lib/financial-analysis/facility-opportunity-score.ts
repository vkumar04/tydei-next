import { clamp01, clamp0100 } from "@/lib/math/clamp"
import type { FacilityProspectiveModel } from "./prospective-impact-model"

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
  dcfImpact: 15,
  cashFlowTiming: 10,
  vendorConcentration: 10,
  growthAlignment: 10,
  technologyEnablement: 5,
} as const

export function computeFacilityOpportunityScore(
  input: FacilityOpportunityScoreInput,
): FacilityOpportunityScore {
  const { model } = input
  const targetEbitda = input.targetEbitdaImpactPct ?? 0.08
  const targetMargin = input.targetMarginPoints ?? 2.0

  const ebitda = model.current.ebitda
  const ebitdaImpactRatio =
    ebitda > 0 ? model.impact.impactToEbitda / ebitda : 0
  const ebitdaScore = scale01(ebitdaImpactRatio / targetEbitda)

  const marginScore = scale01(model.impact.impactToMarginPoints / targetMargin)

  const dcfPerYear = model.current.distributableCashFlowPerYear
  const dcfRatio =
    dcfPerYear > 0
      ? model.impact.impactToDistributableCashFlow / dcfPerYear
      : 0
  const dcfScore = scale01(dcfRatio / targetEbitda)

  const raw: RawComponent[] = [
    { key: "ebitdaImpact", label: "EBITDA Impact", weight: WEIGHTS.ebitdaImpact, score: ebitdaScore },
    { key: "marginImpact", label: "Margin Impact", weight: WEIGHTS.marginImpact, score: marginScore },
    { key: "dcfImpact", label: "DCF Impact", weight: WEIGHTS.dcfImpact, score: dcfScore },
  ]
  if (input.cashFlowTimingScore != null) {
    raw.push({
      key: "cashFlowTiming",
      label: "Cash Flow Timing",
      weight: WEIGHTS.cashFlowTiming,
      score: input.cashFlowTimingScore,
    })
  }
  if (input.vendorConcentrationPct != null) {
    raw.push({
      key: "vendorConcentration",
      label: "Vendor Concentration Risk",
      weight: WEIGHTS.vendorConcentration,
      score: scale01(1 - clamp01(input.vendorConcentrationPct)),
    })
  }
  if (input.growthAlignmentScore != null) {
    raw.push({
      key: "growthAlignment",
      label: "Growth Alignment",
      weight: WEIGHTS.growthAlignment,
      score: input.growthAlignmentScore,
    })
  }
  if (input.technologyEnablementScore != null) {
    raw.push({
      key: "technologyEnablement",
      label: "Technology Enablement",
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
  weight: number
  score: number
}

function mk(c: RawComponent, totalWeight: number): OpportunityScoreComponent {
  const s = clamp0100(c.score)
  const share = totalWeight > 0 ? c.weight / totalWeight : 0
  return {
    key: c.key,
    label: c.label,
    weight: share * 100,
    score: s,
    weightedContribution: share * s,
  }
}
function scale01(ratio: number): number {
  return clamp0100(clamp01(ratio) * 100)
}
