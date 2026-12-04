import {
  computeFacilityProspectiveModel,
  type EnterpriseValueByMultiple,
  type FacilityModelAssumptions,
  type FacilityProspectiveModel,
} from "@/lib/financial-analysis/prospective-impact-model"
import {
  computeFacilityOpportunityScore,
  type FacilityOpportunityScore,
} from "@/lib/financial-analysis/facility-opportunity-score"
import {
  computeConversionTargets,
  type ConversionTargetsResult,
} from "@/lib/financial-analysis/conversion-targets"
import type { FacilityAnalysisData } from "@/lib/actions/facility-analysis-data"

interface CategorySeed {
  category: string
  spendShare: number
  asp: number
  volumeShare: number
}

interface VendorSeed {
  vendor: string
  spendShare: number
}

export const CATEGORY_SEED: CategorySeed[] = [
  { category: "Joint Reconstruction", spendShare: 0.4622, asp: 3119, volumeShare: 0.35 },
  { category: "Spine", spendShare: 0.1763, asp: 4112, volumeShare: 0.18 },
  { category: "Surgical Navigation", spendShare: 0.1755, asp: 6538, volumeShare: 0.08 },
  { category: "Trauma", spendShare: 0.0763, asp: 723, volumeShare: 0.12 },
  { category: "Sports Medicine", spendShare: 0.0751, asp: 525, volumeShare: 0.18 },
  { category: "Wound Care", spendShare: 0.0177, asp: 650, volumeShare: 0.06 },
  { category: "Orthopedic Implants", spendShare: 0.0122, asp: 444, volumeShare: 0.03 },
]

export const VENDOR_SEED: VendorSeed[] = [
  { vendor: "Medtronic", spendShare: 0.3556 },
  { vendor: "Zimmer Biomet", spendShare: 0.2299 },
  { vendor: "Stryker", spendShare: 0.1373 },
  { vendor: "DePuy Synthes", spendShare: 0.1313 },
  { vendor: "Smith & Nephew", spendShare: 0.0818 },
  { vendor: "Arthrex", spendShare: 0.0641 },
]

export const ASSUMED_MARGIN_DEFAULT = 0.7

export const EV_MODELED_LABEL =
  "Modeled estimate at 12x EBITDA, from the assumptions above"

export const ASSUMED_MARGIN_LABEL =
  "Assumed margin (default 70%, not from your data)"

export const CONVERSION_TARGETS_LABEL =
  "Savings allocated by spend share (estimate)"

export interface CategoryAspRow {
  category: string
  spend: number
  asp: number
  share: number
}

export interface VendorShareRow {
  vendor: string
  spend: number
  share: number
}

export interface SupplySpendRow {
  category: string
  spend: number
  share: number
}

export interface CategoryImpactRow {
  category: string
  cases: number
  annualImpact: number
  impactPerCase: number
  marginPct: number
  newMarginPct: number
}

export interface DashboardMargin {
  measuredPct: number | null
  contractedPct: number | null
  usedPct: number
  isAssumed: boolean
  pricedCaseCount: number
  estimatedCaseCount: number
  caseCount: number
}

export interface DashboardModelOptions {
  assumedMarginPct?: number
}

export interface DashboardModel {
  assumptions: FacilityModelAssumptions
  prospective: FacilityProspectiveModel
  enterpriseValue: EnterpriseValueByMultiple
  categoryAsp: CategoryAspRow[]
  vendorShare: VendorShareRow[]
  supplySpend: SupplySpendRow[]
  categoryImpact: CategoryImpactRow[]
  margin: DashboardMargin
  opportunityScore: FacilityOpportunityScore
  conversionTargets: ConversionTargetsResult
}

export function buildDashboardModel(
  assumptions: FacilityModelAssumptions,
  annualSupplySavings: number,
  data?: FacilityAnalysisData,
  options: DashboardModelOptions = {},
): DashboardModel {
  const prospective = computeFacilityProspectiveModel(
    assumptions,
    annualSupplySavings,
  )
  const enterpriseValue =
    prospective.impact.enterpriseValue.find((e) => e.scenario === "expected") ??
    prospective.impact.enterpriseValue[0]!

  const totalSpend = assumptions.currentVendorSpend
  const netRevenue = assumptions.netRevenue
  const totalVolume = assumptions.annualCaseVolume

  const categorySource = data?.hasData ? data.categories : CATEGORY_SEED
  const vendorSource = data?.hasData ? data.vendors : VENDOR_SEED

  const measuredPct = data?.hasData ? data.avgMarginPct : null
  const assumedPct = options.assumedMarginPct ?? ASSUMED_MARGIN_DEFAULT
  const margin: DashboardMargin = {
    measuredPct,
    contractedPct: data?.hasData ? data.contractedMarginPct : null,
    usedPct: measuredPct ?? assumedPct,
    isAssumed: measuredPct === null,
    pricedCaseCount: data?.hasData ? data.reimbursementCoverage.withRate : 0,
    estimatedCaseCount: data?.hasData ? data.reimbursementCoverage.estimated : 0,
    caseCount: data?.hasData ? data.reimbursementCoverage.totalCases : 0,
  }

  const categoryAsp: CategoryAspRow[] = categorySource.map((c) => ({
    category: c.category,
    spend: totalSpend * c.spendShare,
    asp: c.asp,
    share: c.spendShare,
  }))

  const vendorShare: VendorShareRow[] = vendorSource.map((v) => ({
    vendor: v.vendor,
    spend: totalSpend * v.spendShare,
    share: v.spendShare,
  }))

  const supplySpend: SupplySpendRow[] = categorySource.map((c) => ({
    category: c.category,
    spend: totalSpend * c.spendShare,
    share: c.spendShare,
  }))

  const savings = prospective.impact.annualSupplySavings
  const categoryImpact: CategoryImpactRow[] = categorySource.map((c) => {
    const annualImpact = savings * c.spendShare
    const cases = Math.round(totalVolume * c.volumeShare)
    const categoryRevenue = netRevenue * c.volumeShare
    const marginLift =
      categoryRevenue > 0 ? annualImpact / categoryRevenue : 0
    return {
      category: c.category,
      cases,
      annualImpact,
      impactPerCase: cases > 0 ? annualImpact / cases : 0,
      marginPct: margin.usedPct,
      newMarginPct: margin.usedPct + marginLift,
    }
  })

  const opportunityScore = computeFacilityOpportunityScore({
    model: prospective,
    vendorConcentrationPct: vendorSource[0]?.spendShare ?? null,
  })

  const conversionTargets = computeConversionTargets(
    categorySource.map((c) => ({
      category: c.category,
      savingsOpportunity: savings * c.spendShare,
      volumeSharePct: c.volumeShare,
    })),
  )

  return {
    assumptions,
    prospective,
    enterpriseValue,
    categoryAsp,
    vendorShare,
    supplySpend,
    categoryImpact,
    margin,
    opportunityScore,
    conversionTargets,
  }
}
