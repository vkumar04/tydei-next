import { clamp01, clamp0100 } from "@/lib/math/clamp"
import type {
  OpportunityEngineResult,
  OpportunityFitBand,
} from "./opportunity-engine"

export interface VendorOpportunityScoreInput {
  engine: OpportunityEngineResult
  targetShare: number
  rebateCostPct: number | null
  shareOfWalletGainPct: number
  competitiveDisplacementScore: number | null
  multiBuPenetrationScore: number | null
  competitiveThreat?: string | null
  hasCapital?: boolean
}

export interface ScoreDimension {
  key: string
  label: string
  weight: number
  sharePct: number
  score: number
  weightedContribution: number
}

export interface OpportunityFitRead {
  band: OpportunityFitBand
  competitiveThreat: string | null
  recommendedAction: string
}

export interface RecommendedOffer {
  items: string[]
}

export const OPPORTUNITY_SCORE_CAPTION = "Model estimate"

export const LEGACY_SAVED_SCORE_LABEL = "Saved score (earlier model)"

export function savedOpportunityScoreLabel(saved: {
  fitBand?: string | null
}): string {
  return saved.fitBand
    ? `Opportunity score (${OPPORTUNITY_SCORE_CAPTION.toLowerCase()})`
    : LEGACY_SAVED_SCORE_LABEL
}

export function dimensionShareLabel(sharePct: number): string {
  return `${Math.round(sharePct)}% of score`
}

export interface VendorOpportunityScore {
  overall: number
  financial: ScoreDimension[]
  strategic: ScoreDimension[]
  fit: OpportunityFitRead
  recommendedOffer: RecommendedOffer
}

const FINANCIAL_WEIGHTS = {
  revenueGrowth: 15,
  netUnitGrowth: 10,
  rebateCost: 5,
} as const

const STRATEGIC_WEIGHTS = {
  shareOfWalletGain: 10,
  competitiveDisplacement: 10,
  multiBuPenetration: 10,
} as const

export function computeVendorOpportunityScore(
  input: VendorOpportunityScoreInput,
): VendorOpportunityScore {
  const { engine } = input

  const revenueGrowthScore = scale01(
    engine.currentRevenue > 0
      ? engine.incrementalRevenue / engine.currentRevenue / 3
      : engine.incrementalRevenue > 0
        ? 1
        : 0,
  )
  const netUnitScore = scale01(
    engine.currentUnits > 0
      ? engine.netUnitImpact / engine.currentUnits
      : engine.netUnitImpact > 0
        ? 1
        : 0,
  )

  const financial: ScoreDimension[] = [
    dim(
      "revenueGrowth",
      "Revenue Growth",
      FINANCIAL_WEIGHTS.revenueGrowth,
      revenueGrowthScore,
    ),
    dim(
      "netUnitGrowth",
      "Net Unit Growth",
      FINANCIAL_WEIGHTS.netUnitGrowth,
      netUnitScore,
    ),
  ]
  if (input.rebateCostPct != null) {
    financial.push(
      dim(
        "rebateCost",
        "Rebate Cost",
        FINANCIAL_WEIGHTS.rebateCost,
        scale01(1 - clamp01(input.rebateCostPct * 4)),
      ),
    )
  }

  const strategic: ScoreDimension[] = [
    dim(
      "shareOfWalletGain",
      "Share of Wallet Gain",
      STRATEGIC_WEIGHTS.shareOfWalletGain,
      scale01(input.shareOfWalletGainPct),
    ),
  ]
  if (input.competitiveDisplacementScore != null) {
    strategic.push(
      dim(
        "competitiveDisplacement",
        "Competitive Displacement",
        STRATEGIC_WEIGHTS.competitiveDisplacement,
        clamp0100(input.competitiveDisplacementScore),
      ),
    )
  }
  if (input.multiBuPenetrationScore != null) {
    strategic.push(
      dim(
        "multiBuPenetration",
        "Multi-BU Penetration",
        STRATEGIC_WEIGHTS.multiBuPenetration,
        clamp0100(input.multiBuPenetrationScore),
      ),
    )
  }

  const all = [...financial, ...strategic]
  const totalWeight = all.reduce((s, d) => s + d.weight, 0)
  const overall =
    totalWeight > 0
      ? Math.round(
          (all.reduce((s, d) => s + d.weightedContribution, 0) / totalWeight) *
            100,
        )
      : 0

  const withShare = (d: ScoreDimension): ScoreDimension => ({
    ...d,
    sharePct: totalWeight > 0 ? (d.weight / totalWeight) * 100 : 0,
  })

  return {
    overall,
    financial: financial.map(withShare),
    strategic: strategic.map(withShare),
    fit: buildFitRead(input),
    recommendedOffer: buildRecommendedOffer(input),
  }
}

function buildFitRead(input: VendorOpportunityScoreInput): OpportunityFitRead {
  let recommendedAction: string
  if (!input.hasCapital) {
    recommendedAction = "Add SPD financing"
  } else if (input.rebateCostPct != null && input.rebateCostPct > 0.12) {
    recommendedAction = "Restructure rebate to a growth-tied ladder"
  } else {
    recommendedAction = "Lock multi-year commitment with price protection"
  }

  return {
    band: input.engine.fitBand,
    competitiveThreat: input.competitiveThreat ?? null,
    recommendedAction,
  }
}

function buildRecommendedOffer(
  input: VendorOpportunityScoreInput,
): RecommendedOffer {
  const items: string[] = []
  const targetSharePct = Math.round(clamp01(input.targetShare) * 100)
  if (targetSharePct > 0) {
    items.push(`${targetSharePct}% category commitment (your target share)`)
  }
  if (!input.hasCapital) items.push("SPD financing")
  items.push("Growth-tied rebate ladder")
  return { items }
}

function dim(
  key: string,
  label: string,
  weight: number,
  score: number,
): ScoreDimension {
  const s = clamp0100(score)
  return {
    key,
    label,
    weight,
    sharePct: 0,
    score: s,
    weightedContribution: (weight * s) / 100,
  }
}

function scale01(ratio: number): number {
  return clamp0100(clamp01(ratio) * 100)
}
