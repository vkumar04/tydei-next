import {
  DollarSign,
  TrendingUp,
  Percent,
  PieChart,
  BarChart3,
  Shield,
  Lock,
  Coins,
} from "lucide-react"
import type { TermFormValues, TierInput } from "@/lib/validators/contract-terms"

export const termTypes = [
  { value: "spend_rebate", label: "Spend", icon: DollarSign, description: "Rebate based on spend thresholds. Pair with the \"Growth\" baseline calculation method to rebate only spend above a baseline.", disabled: false },
  { value: "market_share", label: "Market Share Spend", icon: PieChart, description: "Flat per-period rebate when current market share % crosses tier threshold. Update Current Market Share on the contract.", disabled: false },
  { value: "volume_rebate", label: "Volume", icon: TrendingUp, description: "Rebate based on procedure count. Set CPT codes on the term; tier thresholds are interpreted as occurrences (not dollars).", disabled: false },
  { value: "carve_out", label: "Carve Out", icon: Shield, description: "Specific items excluded from the broader contract terms — per-line carve-out percent applied via the Pricing tab.", disabled: false },
  { value: "price_reduction", label: "Price reduction", icon: Percent, description: "Pricing-only contract — discounted prices applied via the Pricing tab. No separate rebate accrual.", disabled: false },
  { value: "market_share_price_reduction", label: "Market share Price reduction", icon: PieChart, description: "Pricing-only — discounted prices once market share target is met. Configure prices on the Pricing tab.", disabled: false },

  { value: "po_rebate", label: "Order", icon: DollarSign, description: "Per-order rebate. Tier thresholds are order counts; rebate values are dollars per order.", disabled: false, hidden: true },
  { value: "capitated_price_reduction", label: "Capitated Price Reduction", icon: BarChart3, description: "Pricing-only — discounted procedures once spend threshold is met. Configure prices on the Pricing tab.", disabled: false, hidden: true },
  { value: "capitated_pricing_rebate", label: "Capitated Pricing Rebate", icon: BarChart3, description: "Per-procedure rebate when CPT count crosses tier. Set CPT codes; tier rebateValue is $/procedure.", disabled: false, hidden: true },
  { value: "compliance_rebate", label: "Compliance Rebate", icon: Shield, description: "Flat per-period rebate when compliance % crosses tier threshold. Update Compliance Rate on the contract.", disabled: false, hidden: true },
  { value: "fixed_fee", label: "Fixed Fee", icon: Coins, description: "Fixed dollar rebate per period. Add one tier with rebate type Fixed Rebate and the dollar amount.", disabled: false, hidden: true },
  { value: "locked_pricing", label: "Locked Pricing", icon: Lock, description: "Price catalog locked for the contract duration. Pricing rows are managed via the Pricing tab; no separate rebate accrual.", disabled: false, hidden: true },
  { value: "rebate_per_use", label: "Rebate Per Use", icon: Coins, description: "Per-procedure rebate. Set CPT codes and add one tier at threshold 0 with the dollars per occurrence.", disabled: false, hidden: true },
  { value: "payment_rebate", label: "Payment Rebate", icon: Coins, description: "Per-invoice rebate. Tier thresholds are invoice counts; rebate values are dollars per invoice.", disabled: false, hidden: true },
] as const

export const baselineTypes = [
  { value: "spend_based", label: "Spend Based" },
  { value: "volume_based", label: "Volume Based" },
  { value: "growth_based", label: "Growth Based" },
] as const

export const NON_PERCENT_TIER_TERM_TYPES = new Set([
  "rebate_per_use",
  "capitated_pricing_rebate",
  "compliance_rebate",
  "fixed_fee",
  "payment_rebate",
  "po_rebate",
])

export function createEmptyTerm(): TermFormValues {
  return {
    termName: "",
    termType: "spend_rebate",
    baselineType: "spend_based",
    evaluationPeriod: "annual",
    paymentTiming: "quarterly",
    appliesTo: "all_products",
    rebateMethod: "cumulative",
    growthOnly: false,
    effectiveStart: "",
    effectiveEnd: "",
    tiers: [],
  }
}

export function createEmptyTier(
  tierNumber: number,
  termType?: string,
): TierInput {
  const flatPayoutTermTypes = new Set([
    "fixed_fee",
    "compliance_rebate",
    "payment_rebate",
    "rebate_per_use",
    "capitated_pricing_rebate",
    "po_rebate",
  ])
  let rebateType: TierInput["rebateType"]
  if (termType === "volume_rebate") {
    rebateType = "fixed_rebate_per_unit"
  } else if (termType && flatPayoutTermTypes.has(termType)) {
    rebateType = "fixed_rebate"
  } else {
    rebateType = "percent_of_spend"
  }
  return {
    tierNumber,
    spendMin: 0,
    rebateType,
    rebateValue: 0,
  }
}
