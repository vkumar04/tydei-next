import { z } from "zod"
import {
  dropUncomputedFigures,
  pctFigures,
  usdFigures,
  type CommentaryFigure,
} from "@/lib/ai/commentary-figures"

export interface FacilityInsightSnapshot {
  currentVendorSpend: number
  netRevenue: number
  revenueIsImplied: boolean
  ebitda: number
  dcf: number
  annualSupplySavings: number
  impactToEbitda: number
  impactToMarginPoints: number
  impactToDistributableCashFlow: number
  opportunityScoreOverall: number
  opportunityComponents: { label: string; weight: number; score: number }[]
  evScenarios: {
    scenario: string
    multiple: number
    currentEv: number
    futureEv: number
    incrementalEv: number
  }[]
  topCategories: {
    category: string
    spend: number
    savingsOpportunity: number
  }[]
  topVendors: { vendor: string; spend: number; share: number }[]
  managedCareLowPct: number
  managedCareHighPct: number
}

export const facilityAnalysisInsightsSchema = z.object({
  executiveSummary: z
    .string()
    .describe("2-3 sentence CFO-level summary of the opportunity."),
  opportunityScoreRead: z
    .string()
    .describe(
      "A short read on what is driving the Contract Opportunity Score and where the weak dimensions are.",
    ),
  conversionTargets: z.object({
    narrative: z.string(),
    recommendations: z
      .array(z.string())
      .describe("3-5 concrete conversion recommendations."),
  }),
  managedCare: z.object({
    narrative: z.string(),
    recommendedReimbursementLowPct: z
      .number()
      .describe("Lower bound, % of Medicare equivalent (e.g. 118)."),
    recommendedReimbursementHighPct: z
      .number()
      .describe("Upper bound, % of Medicare equivalent (e.g. 132)."),
  }),
  enterpriseValueNarrative: z
    .string()
    .describe("Plain-language read on the enterprise-value impact."),
})

export type FacilityAnalysisInsights = z.infer<
  typeof facilityAnalysisInsightsSchema
>

export interface VendorInsightSnapshot {
  currentAsp: number
  priceChangePct: number
  currentShare: number
  targetShare: number
  expectedVolumeGrowthPct: number
  addressableSpend: number
  currentRevenue: number
  targetRevenue: number
  incrementalRevenue: number
  netUnitImpact: number
  territoryRecurringRevenue: number
  capitalRoboticRevenue: number
  opportunityFit: "low" | "medium" | "high"
  opportunityScoreOverall: number
  competitiveThreat: string | null
}

export const vendorOpportunityInsightsSchema = z.object({
  opportunityScoreRead: z
    .string()
    .describe(
      "Short read on the Vendor Opportunity Score drivers. Quote only dollar or percent figures that appear in the input.",
    ),
  fitRead: z
    .string()
    .describe(
      "Why the deal sits in its opportunity-fit band and what would move it. No probability or percent of its own.",
    ),
  competitiveThreat: z
    .string()
    .describe("The most likely incumbent / competitive threat, by name or kind."),
  recommendedAction: z
    .string()
    .describe("The single highest-leverage next action, in words."),
  offerIdeas: z
    .array(z.string())
    .describe(
      "Concrete offer levers in words, e.g. 'growth-tied rebate ladder'. No new dollar or percent figures.",
    ),
  offerRationale: z.string(),
})

export type VendorOpportunityInsights = z.infer<
  typeof vendorOpportunityInsightsSchema
>

export function vendorInsightComputedFigures(
  snapshot: VendorInsightSnapshot,
): CommentaryFigure[] {
  return [
    ...usdFigures([
      snapshot.currentAsp,
      snapshot.currentAsp * (1 + snapshot.priceChangePct),
      snapshot.addressableSpend,
      snapshot.addressableSpend * (1 + snapshot.expectedVolumeGrowthPct),
      snapshot.currentRevenue,
      snapshot.targetRevenue,
      snapshot.incrementalRevenue,
      snapshot.territoryRecurringRevenue,
      snapshot.capitalRoboticRevenue,
    ]),
    ...pctFigures([
      snapshot.priceChangePct * 100,
      snapshot.currentShare * 100,
      snapshot.targetShare * 100,
      (snapshot.targetShare - snapshot.currentShare) * 100,
      snapshot.expectedVolumeGrowthPct * 100,
    ]),
  ]
}

export function sanitizeVendorOpportunityInsights(
  insights: VendorOpportunityInsights,
  snapshot: VendorInsightSnapshot,
): VendorOpportunityInsights {
  const computed = vendorInsightComputedFigures(snapshot)
  const clean = (text: string) => dropUncomputedFigures(text, computed)
  return {
    opportunityScoreRead: clean(insights.opportunityScoreRead),
    fitRead: clean(insights.fitRead),
    competitiveThreat: clean(insights.competitiveThreat),
    recommendedAction: clean(insights.recommendedAction),
    offerIdeas: insights.offerIdeas.map(clean).filter((i) => i.length > 0),
    offerRationale: clean(insights.offerRationale),
  }
}
