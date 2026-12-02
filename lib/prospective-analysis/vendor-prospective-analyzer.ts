import type {
  RebateConfig,
  RebateTier,
  TierBoundaryRule,
} from "@/lib/rebates/engine/types"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"

export type VendorFacilityType = "HOSPITAL" | "ASC" | "IDN" | "CLINIC"

export type VendorContractVariant =
  | "USAGE_SPEND"
  | "USAGE_VOLUME"
  | "USAGE_MARKET_SHARE"
  | "CAPITAL_OUTRIGHT"
  | "CAPITAL_LEASE"
  | "CAPITAL_TIE_IN"
  | "SERVICE_FIXED"
  | "SERVICE_VARIABLE"
  | "GPO"
  | "PRICING_ONLY"

export interface VendorPricingScenario {
  scenarioName: string
  unitPrice: number
  estimatedAnnualVolume: number
  rebatePercent?: number
  notes?: string
}

export interface BenchmarkDataPoint {
  vendorItemNo?: string
  category?: string | null
  internalListPrice?: number | null
  internalUnitCost?: number | null
  nationalAvgPrice?: number | null
}

export interface CapitalDealDetails {
  equipmentCost: number
  interestRate?: number
  termMonths?: number
  annualMaintenanceCost?: number
  discountRate?: number
}

export interface VendorProspectiveInput {
  facilityId: string
  facilityName: string
  facilityType: VendorFacilityType
  facilityAnnualCaseVolume?: number
  contractVariant: VendorContractVariant

  pricingScenarios: VendorPricingScenario[]
  proposedRebateConfig?: RebateConfig

  benchmarks: BenchmarkDataPoint[]

  internalUnitCost?: number | null

  facilityEstimatedAnnualSpend: number
  facilityCurrentVendorRevenue?: number
  facilityCurrentVendorShare?: number
  targetVendorShare?: number

  capitalDetails?: CapitalDealDetails

  targetGrossMarginPercent: number
  minimumAcceptableGrossMarginPercent: number
}

export interface VendorScenarioResult {
  scenarioName: string
  unitPrice: number
  estimatedAnnualVolume: number
  annualRevenue: number
  annualRebatePaid: number
  netRevenue: number
  estimatedCOGS: number
  grossProfit: number
  grossMarginPercent: number
  meetsTargetMargin: boolean
  meetsFloorMargin: boolean
  discountFromBenchmarkList: number | null
  notes?: string
}

export interface PenetrationAnalysis {
  currentShare: number
  targetShare: number
  currentAnnualRevenue: number
  targetAnnualRevenue: number
  incrementalRevenueOpportunity: number
}

export interface CapitalAnalysisResult {
  equipmentCost: number
  annualMaintenanceCost: number
  totalDealValue: number
  paybackYears: number | null
  npv: number
  facilityBreakEvenPaymentPerPeriod: number | null
}

export interface TierOptimizationResult {
  achievedTier: RebateTier | null
  distanceToNextTier: number | null
  additionalRebateAtNextTier: number | null
  recommendation: string
}

export interface VendorProspectiveResult {
  scenarioResults: VendorScenarioResult[]
  recommendedScenario: VendorScenarioResult | null
  revenueAtRisk: number
  penetrationAnalysis: PenetrationAnalysis
  capitalAnalysis: CapitalAnalysisResult | null
  tierOptimization: TierOptimizationResult
  warnings: string[]
}

const DEFAULT_GROSS_MARGIN = 0.45

export function analyzeVendorProspective(
  input: VendorProspectiveInput,
): VendorProspectiveResult {
  const warnings: string[] = []

  if (input.pricingScenarios.length === 0) {
    warnings.push("No pricing scenarios provided — cannot analyze.")
  }

  const internalUnitCost =
    input.internalUnitCost != null && input.internalUnitCost > 0
      ? input.internalUnitCost
      : pickInternalUnitCost(input.benchmarks)
  const internalListPrice = pickInternalListPrice(input.benchmarks)

  if (internalUnitCost == null) {
    warnings.push(
      "No internal unit cost provided — falling back to 55% gross-margin (45% COGS) assumption.",
    )
  }

  const scenarioResults: VendorScenarioResult[] = input.pricingScenarios.map(
    (s) => evaluateScenario(s, {
      internalUnitCost,
      internalListPrice,
      targetMargin: input.targetGrossMarginPercent,
      floorMargin: input.minimumAcceptableGrossMarginPercent,
    }),
  )

  const passing = scenarioResults.filter((s) => s.meetsFloorMargin)
  const recommendedScenario =
    passing.length > 0
      ? passing.reduce((best, s) =>
          s.grossMarginPercent > best.grossMarginPercent ? s : best,
        )
      : null

  if (!recommendedScenario && scenarioResults.length > 0) {
    warnings.push(
      "No scenario meets the minimum acceptable gross-margin floor — every offer would lose money for the vendor.",
    )
  }

  const enteredShare = input.facilityCurrentVendorShare

  const shareEnteredAsZero = enteredShare != null && enteredShare <= 0

  const currentAnnualRevenue = shareEnteredAsZero
    ? 0
    : (input.facilityCurrentVendorRevenue ??
      input.facilityEstimatedAnnualSpend * (enteredShare ?? 0))

  let effectiveFacilitySpend = input.facilityEstimatedAnnualSpend
  const spendFloor = shareEnteredAsZero
    ? (input.facilityCurrentVendorRevenue ?? 0)
    : currentAnnualRevenue
  if (spendFloor > effectiveFacilitySpend) {
    effectiveFacilitySpend = spendFloor
    if (!shareEnteredAsZero) {
      warnings.push(
        `Facility estimated annual spend ($${fmt(input.facilityEstimatedAnnualSpend)}) is below your known current revenue ($${fmt(currentAnnualRevenue)}) — using your current revenue as the spend floor. Enter the facility's real total category spend for accurate penetration numbers.`,
      )
    }
  }

  const currentShare =
    enteredShare ??
    (input.facilityCurrentVendorRevenue != null && effectiveFacilitySpend > 0
      ? Math.min(1, currentAnnualRevenue / effectiveFacilitySpend)
      : 0)
  const targetShare =
    input.targetVendorShare ?? Math.max(currentShare, 0.5)
  const revenueAtRisk = currentShare > 0 ? currentAnnualRevenue : 0

  const targetAnnualRevenue = effectiveFacilitySpend * targetShare
  if (targetAnnualRevenue < currentAnnualRevenue) {
    warnings.push(
      "Target share implies LESS revenue than you earn today — the modeled deal is a revenue loss. Check the Current share %, Target share %, and facility spend inputs.",
    )
  }
  const penetrationAnalysis: PenetrationAnalysis = {
    currentShare,
    targetShare,
    currentAnnualRevenue,
    targetAnnualRevenue,
    incrementalRevenueOpportunity: Math.max(
      0,
      targetAnnualRevenue - currentAnnualRevenue,
    ),
  }

  const capitalAnalysis = isCapitalVariant(input.contractVariant)
    ? analyzeCapitalDeal({
        capital: input.capitalDetails,
        recommendedScenarioNetRevenue: recommendedScenario?.netRevenue ?? 0,
        warnings,
      })
    : null

  const tierOptimization = analyzeTierOptimization({
    config: input.proposedRebateConfig,
    recommendedAnnualRevenue: recommendedScenario?.annualRevenue ?? 0,
  })

  return {
    scenarioResults,
    recommendedScenario,
    revenueAtRisk,
    penetrationAnalysis,
    capitalAnalysis,
    tierOptimization,
    warnings,
  }
}

function evaluateScenario(
  s: VendorPricingScenario,
  ctx: {
    internalUnitCost: number | null
    internalListPrice: number | null
    targetMargin: number
    floorMargin: number
  },
): VendorScenarioResult {
  const annualRevenue = s.unitPrice * s.estimatedAnnualVolume
  const rebateRate = (s.rebatePercent ?? 0) / 100
  const annualRebatePaid = annualRevenue * rebateRate
  const netRevenue = annualRevenue - annualRebatePaid

  const unitCost =
    ctx.internalUnitCost != null
      ? ctx.internalUnitCost
      : s.unitPrice * DEFAULT_GROSS_MARGIN

  const estimatedCOGS = unitCost * s.estimatedAnnualVolume
  const grossProfit = netRevenue - estimatedCOGS
  const grossMarginPercent =
    netRevenue > 0 ? grossProfit / netRevenue : 0

  const discountFromBenchmarkList =
    ctx.internalListPrice && ctx.internalListPrice > 0
      ? (ctx.internalListPrice - s.unitPrice) / ctx.internalListPrice
      : null

  return {
    scenarioName: s.scenarioName,
    unitPrice: s.unitPrice,
    estimatedAnnualVolume: s.estimatedAnnualVolume,
    annualRevenue,
    annualRebatePaid,
    netRevenue,
    estimatedCOGS,
    grossProfit,
    grossMarginPercent,
    meetsTargetMargin: grossMarginPercent >= ctx.targetMargin,
    meetsFloorMargin: grossMarginPercent >= ctx.floorMargin,
    discountFromBenchmarkList,
    notes: s.notes,
  }
}

function pickInternalUnitCost(benchmarks: BenchmarkDataPoint[]): number | null {
  for (const b of benchmarks) {
    if (b.internalUnitCost != null && b.internalUnitCost > 0) {
      return b.internalUnitCost
    }
  }
  return null
}

function pickInternalListPrice(
  benchmarks: BenchmarkDataPoint[],
): number | null {
  for (const b of benchmarks) {
    if (b.internalListPrice != null && b.internalListPrice > 0) {
      return b.internalListPrice
    }
  }
  return null
}

function isCapitalVariant(v: VendorContractVariant): boolean {
  return v === "CAPITAL_OUTRIGHT" || v === "CAPITAL_LEASE" || v === "CAPITAL_TIE_IN"
}

function analyzeCapitalDeal(args: {
  capital?: CapitalDealDetails
  recommendedScenarioNetRevenue: number
  warnings: string[]
}): CapitalAnalysisResult | null {
  const { capital, recommendedScenarioNetRevenue, warnings } = args
  if (!capital) {
    warnings.push(
      "Contract variant is capital, but no capitalDetails provided — capital analysis omitted.",
    )
    return null
  }

  const equipmentCost = capital.equipmentCost
  const maintenance = capital.annualMaintenanceCost ?? 0
  const termMonths = capital.termMonths ?? 60
  const termYears = termMonths / 12
  const discountRate = capital.discountRate ?? 0.1

  const totalDealValue = recommendedScenarioNetRevenue * termYears

  const annualNetAfterMaintenance = recommendedScenarioNetRevenue - maintenance
  const paybackYears =
    annualNetAfterMaintenance > 0
      ? equipmentCost / annualNetAfterMaintenance
      : null

  let npv = -equipmentCost
  for (let t = 1; t <= termYears; t++) {
    npv += annualNetAfterMaintenance / Math.pow(1 + discountRate, t)
  }

  const facilityBreakEvenPaymentPerPeriod =
    capital.interestRate != null && termMonths > 0
      ? amortizationPayment(equipmentCost, capital.interestRate / 12, termMonths)
      : null

  return {
    equipmentCost,
    annualMaintenanceCost: maintenance,
    totalDealValue,
    paybackYears,
    npv,
    facilityBreakEvenPaymentPerPeriod,
  }
}

function amortizationPayment(
  principal: number,
  monthlyRate: number,
  months: number,
): number {
  if (monthlyRate === 0) return principal / months
  const f = Math.pow(1 + monthlyRate, months)
  return (principal * monthlyRate * f) / (f - 1)
}

function analyzeTierOptimization(args: {
  config?: RebateConfig
  recommendedAnnualRevenue: number
}): TierOptimizationResult {
  const { config, recommendedAnnualRevenue } = args

  if (!config || !("tiers" in config) || !config.tiers || config.tiers.length === 0) {
    return {
      achievedTier: null,
      distanceToNextTier: null,
      additionalRebateAtNextTier: null,
      recommendation:
        "No tiered rebate config supplied — tier optimization not available.",
    }
  }

  const boundaryRule: TierBoundaryRule =
    "boundaryRule" in config && config.boundaryRule
      ? config.boundaryRule
      : "EXCLUSIVE"

  const tiers = [...config.tiers].sort((a, b) => a.thresholdMin - b.thresholdMin)
  const achieved = determineTier(recommendedAnnualRevenue, tiers, boundaryRule)

  const achievedIdx = achieved
    ? tiers.findIndex((t) => t.tierNumber === achieved.tierNumber)
    : -1
  const nextTier = achievedIdx >= 0 ? tiers[achievedIdx + 1] : tiers[0]

  if (!nextTier) {
    return {
      achievedTier: achieved,
      distanceToNextTier: null,
      additionalRebateAtNextTier: null,
      recommendation: achieved
        ? `Recommended scenario lands in the top tier (${achieved.tierName ?? `Tier ${achieved.tierNumber}`}). No further upside available.`
        : "No tier reached at the recommended-scenario revenue.",
    }
  }

  const distanceToNextTier = Math.max(
    0,
    nextTier.thresholdMin - recommendedAnnualRevenue,
  )

  const currentRate = achieved ? rateAsFraction(achieved.rebateValue) : 0
  const nextRate = rateAsFraction(nextTier.rebateValue)
  const revenueAtNextTier = nextTier.thresholdMin
  const additionalRebateAtNextTier =
    revenueAtNextTier * nextRate - revenueAtNextTier * currentRate

  const recommendation = achieved
    ? `Recommended scenario lands in ${achieved.tierName ?? `Tier ${achieved.tierNumber}`} (rebate ${fmtPct(currentRate)}). Push another $${fmt(distanceToNextTier)} of revenue to reach ${nextTier.tierName ?? `Tier ${nextTier.tierNumber}`} (${fmtPct(nextRate)}) — that's an extra $${fmt(additionalRebateAtNextTier)} per year for the facility.`
    : `Recommended scenario does not yet reach the lowest tier ($${fmt(nextTier.thresholdMin)}). Need another $${fmt(distanceToNextTier)} of revenue to start earning rebates.`

  return {
    achievedTier: achieved,
    distanceToNextTier,
    additionalRebateAtNextTier,
    recommendation,
  }
}

function rateAsFraction(v: number): number {
  return v > 1 ? v / 100 : v
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("en-US")
}

function fmtPct(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`
}
