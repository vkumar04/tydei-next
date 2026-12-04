import { clamp01 } from "@/lib/math/clamp"
import { formatCompactCurrency, formatPercent } from "@/lib/formatting"
import {
  fitBandForScore,
  opportunityFitScore,
  OPPORTUNITY_FIT_LABEL,
  type OpportunityScenarioInput,
} from "@/lib/prospective-analysis/opportunity-engine"

export type OpportunityLeverSource =
  | "slider"
  | "your data"
  | "default"
  | "deal handoff"

export interface OpportunityLeverRow {
  label: string
  value: string
  detail?: string
  contribution?: number
  source: OpportunityLeverSource
}

export type OpportunityExplainKey =
  | "fit"
  | "currentRevenue"
  | "incrementalRevenue"
  | "netUnitImpact"

export interface OpportunityOutputExplanation {
  key: OpportunityExplainKey
  title: string
  formula: string
  levers: OpportunityLeverRow[]
  value: number
  note?: string
}

export interface OpportunityExplainSources {
  priceChangePct: OpportunityLeverSource
  currentShare: OpportunityLeverSource
  targetShare: OpportunityLeverSource
  expectedVolumeGrowthPct: OpportunityLeverSource
  incumbentStrength: OpportunityLeverSource
  addressableSpend: OpportunityLeverSource
  currentAsp: OpportunityLeverSource
}

export const OPPORTUNITY_DATA_SEEDS = [
  "addressableSpend",
  "currentShare",
  "currentAsp",
] as const

export type OpportunityDataSeed = (typeof OPPORTUNITY_DATA_SEEDS)[number]

export const OPPORTUNITY_DATA_SEED_LABEL: Record<OpportunityDataSeed, string> = {
  addressableSpend: "addressable spend",
  currentShare: "current share",
  currentAsp: "current ASP",
}

export function defaultSeededInputs(
  sources: Pick<OpportunityExplainSources, OpportunityDataSeed>,
): OpportunityDataSeed[] {
  return OPPORTUNITY_DATA_SEEDS.filter((k) => sources[k] === "default")
}

const DEFAULT_INCUMBENT_STRENGTH = 0.5

function signedPct(fraction: number, decimals = 0): string {
  const pct = fraction * 100
  return `${pct > 0 ? "+" : ""}${pct.toFixed(decimals)}%`
}

function signed(n: number, decimals = 2): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(decimals)}`
}

function usd(n: number): string {
  return formatCompactCurrency(n, { kDecimals: 1 })
}

export function explainOpportunityEngine(
  scenario: OpportunityScenarioInput,
  sources: OpportunityExplainSources,
): OpportunityOutputExplanation[] {
  const currentShare = clamp01(scenario.currentShare)
  const targetShare = clamp01(scenario.targetShare)
  const incumbent = clamp01(
    scenario.incumbentStrength ?? DEFAULT_INCUMBENT_STRENGTH,
  )
  const growth = scenario.expectedVolumeGrowthPct
  const newAsp = scenario.currentAsp * (1 + scenario.priceChangePct)

  const priceLever = -scenario.priceChangePct * 8
  const shareGap = Math.max(0, targetShare - currentShare)
  const shareLever = -shareGap * 2.2
  const growthLever = growth * 2
  const incumbentLever = -(incumbent - 0.5) * 1.6
  const fitScore = opportunityFitScore({
    priceChangePct: scenario.priceChangePct,
    shareGap: targetShare - currentShare,
    expectedVolumeGrowthPct: growth,
    incumbent,
  })

  const fitExplanation: OpportunityOutputExplanation = {
    key: "fit",
    title: `Opportunity fit: ${OPPORTUNITY_FIT_LABEL[fitBandForScore(fitScore)]}`,
    formula:
      "logistic(0.1 + price + share ask + growth + incumbent): High at 0.60 and above, Medium from 0.35, else Low",
    levers: [
      {
        label: "Model baseline",
        value: "+0.10",
        contribution: 0.1,
        source: "default",
      },
      {
        label: "Price change",
        value: signedPct(scenario.priceChangePct),
        detail: `× −8 = ${signed(priceLever)}`,
        contribution: priceLever,
        source: sources.priceChangePct,
      },
      {
        label: "Share ask (target − current)",
        value: `${signedPct(shareGap)} pts`,
        detail: `× −2.2 = ${signed(shareLever)}`,
        contribution: shareLever,
        source: sources.targetShare,
      },
      {
        label: "Volume growth",
        value: signedPct(growth),
        detail: `× 2 = ${signed(growthLever)}`,
        contribution: growthLever,
        source: sources.expectedVolumeGrowthPct,
      },
      {
        label: "Incumbent strength",
        value: formatPercent(incumbent * 100, 0),
        detail: `−(x − 0.5) × 1.6 = ${signed(incumbentLever)}`,
        contribution: incumbentLever,
        source: sources.incumbentStrength,
      },
    ],
    value: fitScore,
    note: "Hand-set weights, never calibrated against won or lost deals, so it is a band and not a probability. A price cut raises it; a bigger share ask and a stronger incumbent lower it.",
  }

  const currentRevenue = scenario.addressableSpend * currentShare
  const grownAddressable = scenario.addressableSpend * (1 + growth)
  const targetRevenue = grownAddressable * targetShare
  const incrementalRevenue = targetRevenue - currentRevenue

  const currentRevenueExplanation: OpportunityOutputExplanation = {
    key: "currentRevenue",
    title: "Current Revenue",
    formula: "addressable spend × current share",
    levers: [
      {
        label: "Addressable spend",
        value: usd(scenario.addressableSpend),
        source: sources.addressableSpend,
      },
      {
        label: "Current share",
        value: formatPercent(currentShare * 100, 1),
        source: sources.currentShare,
      },
    ],
    value: currentRevenue,
  }

  const incrementalExplanation: OpportunityOutputExplanation = {
    key: "incrementalRevenue",
    title: "Incremental Revenue",
    formula: "addressable × (1 + growth) × target share − current revenue",
    levers: [
      {
        label: "Addressable spend",
        value: usd(scenario.addressableSpend),
        source: sources.addressableSpend,
      },
      {
        label: "Volume growth",
        value: signedPct(growth),
        detail: `→ ${usd(grownAddressable)} grown`,
        source: sources.expectedVolumeGrowthPct,
      },
      {
        label: "Target share",
        value: formatPercent(targetShare * 100, 0),
        detail: `→ ${usd(targetRevenue)} target`,
        source: sources.targetShare,
      },
      {
        label: "Current revenue (subtracted)",
        value: usd(currentRevenue),
        source: sources.currentShare,
      },
    ],
    value: incrementalRevenue,
    note: "Price change deliberately does not move revenue — market share is a share of category dollars (dollar-share model). Price moves units and the fit band instead.",
  }

  const currentUnits =
    scenario.currentAsp > 0 ? currentRevenue / scenario.currentAsp : 0
  const targetUnits = newAsp > 0 ? targetRevenue / newAsp : 0
  const netUnitImpact = targetUnits - currentUnits

  const netUnitExplanation: OpportunityOutputExplanation = {
    key: "netUnitImpact",
    title: "Net Unit Impact",
    formula: "target revenue ÷ new ASP − current revenue ÷ current ASP",
    levers: [
      {
        label: "Current ASP",
        value: usd(scenario.currentAsp),
        source: sources.currentAsp,
      },
      {
        label: "Price change → new ASP",
        value: signedPct(scenario.priceChangePct),
        detail: `→ ${usd(newAsp)}`,
        source: sources.priceChangePct,
      },
      {
        label: "Current revenue",
        value: usd(currentRevenue),
        detail: `÷ ASP = ${Math.round(currentUnits).toLocaleString("en-US")} units`,
        source: sources.currentShare,
      },
      {
        label: "Target revenue",
        value: usd(targetRevenue),
        detail: `÷ new ASP = ${Math.round(targetUnits).toLocaleString("en-US")} units`,
        source: sources.targetShare,
      },
    ],
    value: netUnitImpact,
    note: "A price cut converts the same dollar share into more units.",
  }

  return [
    fitExplanation,
    currentRevenueExplanation,
    incrementalExplanation,
    netUnitExplanation,
  ]
}
