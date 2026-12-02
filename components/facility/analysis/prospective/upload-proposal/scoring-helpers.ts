import type { AnalyzeProposalInput } from "@/lib/actions/prospective-analysis"
import type { PricingFileAnalysis } from "@/lib/prospective-analysis/pricing-file-analysis"
import type { ContractVariant } from "@/lib/contracts/clause-risk-analyzer"

export const CONTRACT_VARIANT_OPTIONS: {
  value: ContractVariant
  label: string
}[] = [
  { value: "USAGE_SPEND", label: "Usage — Spend tiers" },
  { value: "USAGE_VOLUME", label: "Usage — Volume tiers" },
  { value: "USAGE_CARVEOUT", label: "Usage — Carve-out" },
  { value: "USAGE_MARKET_SHARE", label: "Usage — Market share" },
  { value: "USAGE_CAPITATED", label: "Usage — Capitated" },
  { value: "USAGE_TIEIN", label: "Usage — Tie-in" },
  { value: "CAPITAL_PURCHASE", label: "Capital — Purchase" },
  { value: "CAPITAL_LEASE", label: "Capital — Lease" },
  { value: "CAPITAL_TIEIN", label: "Capital — Tie-in" },
  { value: "SERVICE_MAINTENANCE", label: "Service — Maintenance" },
  { value: "SERVICE_FULL", label: "Service — Full-service" },
  { value: "GPO", label: "GPO" },
  { value: "PRICING_ONLY", label: "Pricing only" },
]

export interface ExtractedContract {
  contractName: string
  vendorName: string
  contractType: string
  effectiveDate: string
  expirationDate: string
  totalValue?: number
  description?: string
  terms: {
    termName: string
    termType: string
    tiers: {
      tierNumber: number
      spendMin?: number
      spendMax?: number
      rebateValue?: number
    }[]
  }[]
}

const SPEND_DOLLAR_TERM_TYPES = new Set([
  "spend_rebate",
  "growth_rebate",
  "percent_of_spend",
  "spend_based",
  "usage",
  "",
])
export function isSpendDollarTerm(termType: string | null | undefined): boolean {
  const norm = String(termType ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
  return SPEND_DOLLAR_TERM_TYPES.has(norm)
}

export function priceVsMarketFromAnalysis(
  analysis: PricingFileAnalysis | null,
): number {
  if (!analysis || analysis.summary.itemsWithCOGMatch <= 0) return 0
  return -(Math.round(analysis.summary.avgVariancePercent * 10) / 10)
}

export function buildScoringInput(
  extracted: ExtractedContract,
  currentSpend: number,
  priceVsMarketPct = 0,
): AnalyzeProposalInput {
  const proposedAnnualSpend = extracted.totalValue ?? currentSpend * 1
  const spendTiers = extracted.terms
    .filter((t) => isSpendDollarTerm(t.termType))
    .flatMap((t) => t.tiers)
  const topTierRate =
    spendTiers.map((t) => t.rebateValue ?? 0).reduce((max, v) => (v > max ? v : max), 0) || 0

  const topTierMinSpend =
    spendTiers.map((t) => t.spendMin ?? 0).reduce((max, v) => (v > max ? v : max), 0) || 0

  let termYears = 3
  if (extracted.effectiveDate && extracted.expirationDate) {
    const start = new Date(extracted.effectiveDate).getTime()
    const end = new Date(extracted.expirationDate).getTime()
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      const parsed = Math.round((end - start) / (365.25 * 24 * 3600 * 1000))
      termYears = Math.min(20, Math.max(1, parsed))
    }
  }

  return {
    proposedAnnualSpend,
    currentSpend,
    priceVsMarket: priceVsMarketPct,
    minimumSpend: topTierMinSpend,
    proposedRebateRate: topTierRate,
    termYears,
    exclusivity: false,
    marketShareCommitment: null,
    minimumSpendIsHighPct:
      currentSpend > 0 ? topTierMinSpend > currentSpend * 0.8 : false,
    priceProtection: false,
    paymentTermsNet60Or90: false,
    volumeDiscountAbove5Percent: false,
  }
}

export function deriveContractVariant(extracted: ExtractedContract): ContractVariant {
  const termTypes = new Set(
    (extracted.terms ?? []).map((t) => String(t.termType ?? "").trim()),
  )
  switch (extracted.contractType) {
    case "capital":
      return "CAPITAL_PURCHASE"
    case "tie_in":
      return "CAPITAL_TIEIN"
    case "service":
      return "SERVICE_MAINTENANCE"
    case "grouped":
      return "GPO"
    case "pricing_only":
      return "PRICING_ONLY"
    default:
      if (termTypes.has("market_share")) return "USAGE_MARKET_SHARE"
      if (termTypes.has("carve_out")) return "USAGE_CARVEOUT"
      if (termTypes.has("volume_rebate")) return "USAGE_VOLUME"
      return "USAGE_SPEND"
  }
}
