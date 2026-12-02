export interface ProspectiveFacility {
  id: string
  name: string
}

export interface ProspectiveTermTier {
  _uid: string
  min: number
  max?: number
  value: number
}

export interface ProspectiveTerm {
  id: string
  termType: "spend_rebate" | "volume_rebate" | "market_share_rebate" | "price_reduction"
  name: string
  targetType: "spend" | "volume" | "market_share"
  targetValue: number
  rebatePercent: number
  rebateType: "percent" | "fixed" | "per_unit"
  tiers: ProspectiveTermTier[]
}

export interface MonthlyUsage {
  month: string
  volume: number
  revenue: number
  avgPrice: number
}

export interface ProposalProduct {
  benchmarkId: string
  productName: string
  refNumber?: string
  proposedPrice: number
  currentPrice?: number
  projectedVolume: number
  historicalAvgPrice?: number
  historicalAvgVolume?: number
  costBasis?: number
  monthlyUsage?: MonthlyUsage[]
  fromPricingFile?: boolean
}

export interface NewProposalState {
  proposalName: string
  facilityId: string
  facilityName: string
  isMultiFacility: boolean
  facilities: ProspectiveFacility[]
  productCategory: string
  productCategories: string[]
  isGrouped: boolean
  groupName: string
  divisions?: string[]
  contractLength: number
  startDate?: string
  paymentTerms?: string
  projectedSpend: number
  projectedVolume: number
  totalOpportunity: number
  terms: ProspectiveTerm[]
  products: ProposalProduct[]
  marketShareCommitment: number
  gpoFee: number
  aiNotes: string
}

export interface TermSuggestionsState {
  data: {
    negotiationAdvice?: string[]
    suggestedTerms?: { type: string; description: string; rationale: string }[]
    riskFactors?: string[]
    competitiveStrategy?: string | null
    urgencyAssessment?: string
    dealStrength?: "strong" | "moderate" | "weak"
    recommendedDiscount?: string | null
  } | null
}

export interface FileUploadProgressState {
  isLoading: boolean
  type: "usage" | "pricing" | null
  progress: number
  message: string
}

export const PRODUCT_CATEGORIES = [
  "Biologics",
  "Ortho-Spine",
  "Disposables",
  "Capital Equipment",
  "Instruments",
  "Cardiovascular",
  "General Surgery",
]

export { formatCompactCurrency as formatCurrencyShort } from "@/lib/formatting"
