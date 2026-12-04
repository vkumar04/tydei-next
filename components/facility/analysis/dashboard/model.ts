import {
  computeFacilityProspectiveModel,
  IMPLIED_SUPPLY_COST_PCT,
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

export const EV_MODELED_LABEL =
  "Modeled estimate at 12x EBITDA, from the assumptions above"

export const CONVERSION_TARGETS_LABEL =
  "Savings allocated by spend share (estimate)"

export const OPPORTUNITY_SCORE_NEEDS_MEASURED_REVENUE =
  "The opportunity score needs measured revenue, or revenue you enter, that covers supply spend. Without it, its EBITDA and margin inputs come only from the default assumptions."

export type RevenueBasis = "measured" | "measured_partial" | "entered" | "implied"

export function revenueBasisSupportsScore(basis: RevenueBasis): boolean {
  return basis === "measured" || basis === "entered"
}

export interface RevenueBasisInput {
  mode: "actuals" | "manual"
  avgReimbursementPerCase: number
  seed: { avgReimbursementPerCase: number; implied: boolean }
  revenueIsImplied: boolean
}

export function resolveRevenueBasis(input: RevenueBasisInput): RevenueBasis {
  if (input.mode === "actuals") {
    return input.revenueIsImplied ? "measured_partial" : "measured"
  }
  if (input.avgReimbursementPerCase <= 0) {
    return input.revenueIsImplied ? "implied" : "measured"
  }
  if (input.avgReimbursementPerCase === input.seed.avgReimbursementPerCase) {
    return input.seed.implied ? "implied" : "measured"
  }
  return "entered"
}

export function netRevenueBasisLabel(basis: RevenueBasis): string {
  if (basis === "measured_partial") {
    return "measured on priced cases only, below supply spend"
  }
  if (basis === "implied") {
    return `implied: supply spend ÷ ${Math.round(IMPLIED_SUPPLY_COST_PCT * 100)}% assumed supply cost`
  }
  if (basis === "entered") return "entered: avg reimbursement / case × annual cases"
  return "measured: case-costing reimbursement"
}

export function ebitdaBasisLabel(ebitdaMarginPct: number): string {
  return `assumed ${Math.round(ebitdaMarginPct * 100)}% EBITDA margin`
}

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
  annualImpact: number
  marginLiftPoints: number
}

export interface DashboardMargin {
  measuredPct: number | null
  contractedPct: number | null
  pricedCaseCount: number
  estimatedCaseCount: number
  caseCount: number
}

export interface DashboardModelOptions {
  revenueBasis?: RevenueBasis
}

export interface DashboardModel {
  assumptions: FacilityModelAssumptions
  revenueBasis: RevenueBasis
  prospective: FacilityProspectiveModel
  enterpriseValue: EnterpriseValueByMultiple
  categoryAsp: CategoryAspRow[]
  vendorShare: VendorShareRow[]
  supplySpend: SupplySpendRow[]
  categoryImpact: CategoryImpactRow[]
  margin: DashboardMargin
  opportunityScore: FacilityOpportunityScore | null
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

  const categorySource = data?.hasData ? data.categories : CATEGORY_SEED
  const vendorSource = data?.hasData ? data.vendors : VENDOR_SEED

  const revenueBasis: RevenueBasis =
    options.revenueBasis ??
    (data?.hasData && !data.revenueIsImplied ? "measured" : "implied")

  const margin: DashboardMargin = {
    measuredPct: data?.hasData ? data.avgMarginPct : null,
    contractedPct: data?.hasData ? data.contractedMarginPct : null,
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
    return {
      category: c.category,
      annualImpact,
      marginLiftPoints: netRevenue > 0 ? (annualImpact / netRevenue) * 100 : 0,
    }
  })

  const opportunityScore =
    !revenueBasisSupportsScore(revenueBasis)
      ? null
      : computeFacilityOpportunityScore({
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
    revenueBasis,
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
