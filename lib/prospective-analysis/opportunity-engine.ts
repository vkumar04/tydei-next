import { clamp01 } from "@/lib/math/clamp"
import { formatPercent } from "@/lib/formatting"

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

export type WinProbabilityBand = "long_shot" | "competitive" | "likely"

export const WIN_PROBABILITY_BAND_LABEL: Record<WinProbabilityBand, string> = {
  long_shot: "Long-shot likelihood",
  competitive: "Competitive",
  likely: "Likely to convert",
}

export interface OpportunityEngineResult {
  winProbability: number
  winProbabilityBand: WinProbabilityBand

  currentRevenue: number
  targetRevenue: number
  incrementalRevenue: number

  currentUnits: number
  targetUnits: number
  netUnitImpact: number

  blendedMarketShare: number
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

  const blendedMarketShare =
    grownAddressable > 0 ? targetRevenue / grownAddressable : 0

  const capitalRoboticRevenue = Math.max(0, input.capitalRoboticRevenue ?? 0)
  const territoryRecurringRevenue =
    input.recurringServiceRevenue != null
      ? Math.max(0, input.recurringServiceRevenue)
      : Math.max(0, targetRevenue)

  const winProbability = computeWinProbability({
    priceChangePct: input.priceChangePct,
    shareGap: targetShare - currentShare,
    expectedVolumeGrowthPct: input.expectedVolumeGrowthPct,
    incumbent,
  })

  return {
    winProbability,
    winProbabilityBand: bandForWinProbability(winProbability),
    currentRevenue,
    targetRevenue,
    incrementalRevenue,
    currentUnits,
    targetUnits,
    netUnitImpact,
    blendedMarketShare,
    addressableSpend: input.addressableSpend,
    territoryRecurringRevenue,
    capitalRoboticRevenue,
  }
}

export function computeWinProbability(args: {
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

export function bandForWinProbability(p: number): WinProbabilityBand {
  if (p >= 0.6) return "likely"
  if (p >= 0.35) return "competitive"
  return "long_shot"
}

export function winProbabilityRiskLevel(p: number): "Low" | "Medium" | "High" {
  if (p >= 0.6) return "Low"
  if (p >= 0.35) return "Medium"
  return "High"
}

export function insightFitForWinProbability(
  band: WinProbabilityBand,
): "low" | "medium" | "high" {
  if (band === "likely") return "high"
  if (band === "competitive") return "medium"
  return "low"
}

export function savedWinProbabilityLabel(saved: {
  fitBand?: "low" | "medium" | "high" | null
  winProbability?: number | null
}): string {
  if (
    typeof saved.winProbability === "number" &&
    Number.isFinite(saved.winProbability)
  ) {
    return formatPercent(saved.winProbability * 100)
  }
  if (saved.fitBand) {
    return `${saved.fitBand.charAt(0).toUpperCase()}${saved.fitBand.slice(1)} fit band`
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
