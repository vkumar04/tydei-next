export type RebateType =
  | "SPEND_REBATE"
  | "VOLUME_REBATE"
  | "TIER_PRICE_REDUCTION"
  | "MARKET_SHARE_REBATE"
  | "MARKET_SHARE_PRICE_REDUCTION"
  | "CAPITATED"
  | "CARVE_OUT"
  | "TIE_IN_CAPITAL"

export type TierMethod = "CUMULATIVE" | "MARGINAL"

export type TierBoundaryRule = "EXCLUSIVE" | "INCLUSIVE"

export type BaselineType =
  | "PRIOR_YEAR_ACTUAL"
  | "NEGOTIATED_FIXED"
  | "NONE"

export type SpendBasis =
  | "ALL_SPEND"
  | "REFERENCE_NUMBER"
  | "PRODUCT_CATEGORY"
  | "MULTI_CATEGORY"

export type PriceReductionTrigger = "RETROACTIVE" | "FORWARD_ONLY"

export type TrueUpShortfallHandling = "BILL_IMMEDIATELY" | "CARRY_FORWARD"

export type CarveOutRateType = "PERCENT_OF_SPEND" | "FIXED_PER_UNIT"

export interface RebateTier {
  tierNumber: number
  tierName?: string | null
  thresholdMin: number
  thresholdMax: number | null
  rebateValue: number
  reducedPrice?: number | null
  priceReductionPercent?: number | null
  fixedRebateAmount?: number | null
}

export interface PurchaseRecord {
  referenceNumber: string
  productCategory?: string | null
  quantity: number
  unitPrice: number
  extendedPrice: number
  purchaseDate: Date
  cptCode?: string | null
  caseId?: string | null
}

export interface PeriodData {
  purchases: PurchaseRecord[]
  totalSpend: number
  totalCategorySpend?: number | null
  vendorCategorySpend?: number | null
  priorAccruals?: number | null
  priorYearActualSpend?: number | null
  periodLabel?: string | null
}

export interface SpendRebateConfig {
  type: "SPEND_REBATE"
  method: TierMethod
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  spendBasis: SpendBasis
  baselineType: BaselineType
  negotiatedBaseline?: number | null
  growthOnly?: boolean
  referenceNumbers?: string[]
  productCategory?: string | null
  categories?: string[]
}

export interface VolumeRebateConfig {
  type: "VOLUME_REBATE"
  method: TierMethod
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  cptCodes: string[]
  baselineType: BaselineType
  negotiatedBaseline?: number | null
  growthOnly?: boolean
  fixedRebatePerOccurrence?: number | null
}

export interface TierPriceReductionConfig {
  type: "TIER_PRICE_REDUCTION"
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  spendBasis: SpendBasis
  trigger: PriceReductionTrigger
  referenceNumbers?: string[]
  productCategory?: string | null
  categories?: string[]
}

export interface MarketShareRebateConfig {
  type: "MARKET_SHARE_REBATE"
  method: TierMethod
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  marketShareVendorId?: string | null
  marketShareCategory?: string | null
}

export interface MarketSharePriceReductionConfig {
  type: "MARKET_SHARE_PRICE_REDUCTION"
  boundaryRule: TierBoundaryRule
  tiers: RebateTier[]
  trigger: PriceReductionTrigger
  marketShareCategory?: string | null
}

export interface CapitatedConfig {
  type: "CAPITATED"
  groupedReferenceNumbers: string[]
  periodCap: number
  embeddedRebate?:
    | SpendRebateConfig
    | TierPriceReductionConfig
    | null
}

export interface CarveOutLineConfig {
  referenceNumber: string
  rateType: CarveOutRateType
  rebatePercent?: number | null
  rebatePerUnit?: number | null
}

export interface CarveOutConfig {
  type: "CARVE_OUT"
  lines: CarveOutLineConfig[]
}

export interface TieInCapitalConfig {
  type: "TIE_IN_CAPITAL"
  capitalCost: number
  downPayment?: number
  interestRate: number
  termMonths: number
  period: "monthly" | "quarterly" | "semi_annual" | "annual"
  shortfallHandling: TrueUpShortfallHandling
  rebateEngine:
    | SpendRebateConfig
    | VolumeRebateConfig
    | CarveOutConfig
    | MarketShareRebateConfig
}

export type RebateConfig =
  | SpendRebateConfig
  | VolumeRebateConfig
  | TierPriceReductionConfig
  | MarketShareRebateConfig
  | MarketSharePriceReductionConfig
  | CapitatedConfig
  | CarveOutConfig
  | TieInCapitalConfig

export interface TierResult {
  tier: RebateTier
  thresholdReached: number
  rebateAmount: number
  amountToNextTier: number | null
  bracketBreakdown?: Array<{
    tierNumber: number
    bracketSpend: number
    bracketRate: number
    bracketRebate: number
  }>
}

export interface PriceReductionLineResult {
  referenceNumber: string
  purchaseDate: Date
  quantity: number
  originalUnitPrice: number
  effectiveUnitPrice: number
  totalLineReduction: number
}

export interface CarveOutLineResult {
  referenceNumber: string
  rateType: CarveOutRateType
  totalSpend: number
  totalUnits: number
  lineRebate: number
  warning?: string
}

export interface AmortizationEntry {
  periodNumber: number
  openingBalance: number
  interestCharge: number
  principalDue: number
  amortizationDue: number
  closingBalance: number
}

export interface RebateResult {
  type: RebateType
  rebateEarned: number
  priceReductionValue: number
  eligibleSpend: number
  tierResult?: TierResult | null
  priceReductionLines?: PriceReductionLineResult[]
  carveOutLines?: CarveOutLineResult[]
  amortizationEntry?: AmortizationEntry | null
  trueUpAdjustment: number
  warnings: string[]
  errors: string[]
  periodLabel?: string | null
}

export interface EngineOptions {
  verbose?: boolean
  periodLabel?: string | null
}

export function zeroResult(type: RebateType, periodLabel?: string | null): RebateResult {
  return {
    type,
    rebateEarned: 0,
    priceReductionValue: 0,
    eligibleSpend: 0,
    tierResult: null,
    trueUpAdjustment: 0,
    warnings: [],
    errors: [],
    periodLabel: periodLabel ?? null,
  }
}
