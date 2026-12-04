import { clamp01 } from "@/lib/math/clamp"

export interface OpportunityScenarioInput {
  currentAsp: number
  priceChangePct: number

  addressableSpend: number
  currentShare: number
  targetShare: number

  expectedVolumeGrowthPct: number

  grossMarginPct?: number

  capitalRoboticRevenue?: number
  recurringServiceRevenue?: number

  incumbentStrength?: number
}

export type OpportunityFitBand = "low" | "medium" | "high"

export const OPPORTUNITY_FIT_LABEL: Record<OpportunityFitBand, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
}

export const OPPORTUNITY_FIT_CAPTION =
  "Opportunity fit (model estimate, not a probability)"

export interface OpportunityEngineResult {
  fitBand: OpportunityFitBand

  currentRevenue: number
  targetRevenue: number
  incrementalRevenue: number

  currentUnits: number
  targetUnits: number
  netUnitImpact: number

  addressableSpend: number

  territoryRecurringRevenue: number
  capitalRoboticRevenue: number
}

const DEFAULT_INCUMBENT_STRENGTH = 0.5

export function computeOpportunityEngine(
  input: OpportunityScenarioInput,
): OpportunityEngineResult {
  const incumbent = clamp01(input.incumbentStrength ?? DEFAULT_INCUMBENT_STRENGTH)

  const currentShare = clamp01(input.currentShare)
  const targetShare = clamp01(input.targetShare)
  const newAsp = input.currentAsp * (1 + input.priceChangePct)

  const currentRevenue = input.addressableSpend * currentShare
  const grownAddressable =
    input.addressableSpend * (1 + input.expectedVolumeGrowthPct)
  const targetRevenue = grownAddressable * targetShare
  const incrementalRevenue = targetRevenue - currentRevenue

  const currentUnits =
    input.currentAsp > 0 ? currentRevenue / input.currentAsp : 0
  const targetUnits = newAsp > 0 ? targetRevenue / newAsp : 0
  const netUnitImpact = targetUnits - currentUnits

  const capitalRoboticRevenue = Math.max(0, input.capitalRoboticRevenue ?? 0)
  const territoryRecurringRevenue =
    input.recurringServiceRevenue != null
      ? Math.max(0, input.recurringServiceRevenue)
      : Math.max(0, targetRevenue)

  return {
    fitBand: fitBandForScore(
      opportunityFitScore({
        priceChangePct: input.priceChangePct,
        shareGap: targetShare - currentShare,
        expectedVolumeGrowthPct: input.expectedVolumeGrowthPct,
        incumbent,
      }),
    ),
    currentRevenue,
    targetRevenue,
    incrementalRevenue,
    currentUnits,
    targetUnits,
    netUnitImpact,
    addressableSpend: input.addressableSpend,
    territoryRecurringRevenue,
    capitalRoboticRevenue,
  }
}

export function opportunityFitScore(args: {
  priceChangePct: number
  shareGap: number
  expectedVolumeGrowthPct: number
  incumbent: number
}): number {
  const { priceChangePct, shareGap, expectedVolumeGrowthPct, incumbent } = args

  const priceLever = -priceChangePct * 8
  const shareLever = -Math.max(0, shareGap) * 2.2
  const growthLever = expectedVolumeGrowthPct * 2
  const incumbentLever = -(incumbent - 0.5) * 1.6

  const z = 0.1 + priceLever + shareLever + growthLever + incumbentLever
  return clamp01(1 / (1 + Math.exp(-z)))
}

export function fitBandForScore(score: number): OpportunityFitBand {
  if (score >= 0.6) return "high"
  if (score >= 0.35) return "medium"
  return "low"
}

export function savedOpportunityFitLabel(saved: {
  fitBand?: OpportunityFitBand | null
  winProbability?: number | null
}): string {
  if (saved.fitBand) return OPPORTUNITY_FIT_LABEL[saved.fitBand]
  if (
    typeof saved.winProbability === "number" &&
    Number.isFinite(saved.winProbability)
  ) {
    return OPPORTUNITY_FIT_LABEL[fitBandForScore(saved.winProbability)]
  }
  return "—"
}

export const DEFAULT_OPPORTUNITY_SCENARIO: OpportunityScenarioInput = {
  currentAsp: 1200,
  priceChangePct: -0.05,
  addressableSpend: 10_500_000,
  currentShare: 0.08,
  targetShare: 0.6,
  expectedVolumeGrowthPct: 0.08,
  grossMarginPct: 0.55,
  capitalRoboticRevenue: 1_300_000,
  incumbentStrength: 0.6,
}
