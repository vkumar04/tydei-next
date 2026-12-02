import type {
  ContractTerm as PrismaContractTerm,
  ContractTier as PrismaContractTier,
} from "@/lib/generated/prisma/client"
import { scaleRebateValueForEngine } from "@/lib/rebates/calculate"
import type {
  BaselineType,
  CapitatedConfig,
  MarketShareRebateConfig,
  RebateConfig,
  RebateTier,
  SpendBasis,
  SpendRebateConfig,
  TierBoundaryRule,
  TierMethod,
  TierPriceReductionConfig,
  VolumeRebateConfig,
} from "@/lib/rebates/engine/types"

export type PrismaTermWithTiers = PrismaContractTerm & {
  tiers: PrismaContractTier[]
}

type EligibleAmountBasis = "count" | "dollars"

function mapTier(
  t: PrismaContractTier,
  basis: EligibleAmountBasis,
): RebateTier {
  const isFixedRebate = t.rebateType === "fixed_rebate"
  const isUnitBased =
    t.rebateType === "fixed_rebate_per_unit" ||
    t.rebateType === "per_procedure_rebate"
  let rebateValueForEngine: number
  if (isFixedRebate) {
    rebateValueForEngine = 0
  } else if (isUnitBased && basis === "count") {
    rebateValueForEngine = Number(t.rebateValue) * 100
  } else if (isUnitBased) {
    rebateValueForEngine = 0
  } else {
    rebateValueForEngine = scaleRebateValueForEngine(
      t.rebateValue,
      t.rebateType,
    )
  }
  return {
    tierNumber: t.tierNumber,
    tierName: t.tierName ?? null,
    thresholdMin: Number(t.spendMin),
    thresholdMax:
      t.spendMax === null || t.spendMax === undefined
        ? null
        : Number(t.spendMax),
    rebateValue: rebateValueForEngine,
    fixedRebateAmount: isFixedRebate
      ? Number(t.rebateValue)
      : t.fixedRebateAmount === null || t.fixedRebateAmount === undefined
        ? null
        : Number(t.fixedRebateAmount),
    reducedPrice:
      t.reducedPrice === null || t.reducedPrice === undefined
        ? null
        : Number(t.reducedPrice),
    priceReductionPercent:
      t.priceReductionPercent === null ||
      t.priceReductionPercent === undefined
        ? null
        : Number(t.priceReductionPercent),
  }
}

function mapMethod(rebateMethod: string | null | undefined): TierMethod {
  return rebateMethod === "marginal" ? "MARGINAL" : "CUMULATIVE"
}

function mapBoundaryRule(
  rule: string | null | undefined,
): TierBoundaryRule {
  return rule === "inclusive" ? "INCLUSIVE" : "EXCLUSIVE"
}

function mapBaselineType(
  baselineType: string | null | undefined,
  hasNegotiated: boolean,
): BaselineType {
  if (baselineType === "growth_based") return "PRIOR_YEAR_ACTUAL"
  if (hasNegotiated) return "NEGOTIATED_FIXED"
  return "NONE"
}

function mapSpendBasis(
  appliesTo: string | null | undefined,
  categories: string[] | null | undefined,
  referenceNumbers: string[] | null | undefined,
): SpendBasis {
  if (appliesTo === "specific_reference" || (referenceNumbers?.length ?? 0) > 0) {
    return "REFERENCE_NUMBER"
  }
  if (appliesTo === "specific_category" && (categories?.length ?? 0) > 1) {
    return "MULTI_CATEGORY"
  }
  if (appliesTo === "specific_category") {
    return "PRODUCT_CATEGORY"
  }
  return "ALL_SPEND"
}

function buildSpendRebateConfig(
  term: PrismaTermWithTiers,
): SpendRebateConfig {
  const tiers = term.tiers.map((t) => mapTier(t, "dollars"))
  const hasNegotiated =
    term.negotiatedBaseline !== null && term.negotiatedBaseline !== undefined
  const spendBasis = mapSpendBasis(
    term.appliesTo,
    term.categories,
    term.referenceNumbers,
  )
  return {
    type: "SPEND_REBATE",
    method: mapMethod(term.rebateMethod),
    boundaryRule: mapBoundaryRule(term.boundaryRule),
    tiers,
    spendBasis,
    baselineType: mapBaselineType(term.baselineType, hasNegotiated),
    negotiatedBaseline: hasNegotiated
      ? Number(term.negotiatedBaseline)
      : null,
    growthOnly: term.growthOnly ?? false,
    referenceNumbers:
      spendBasis === "REFERENCE_NUMBER" && term.referenceNumbers?.length
        ? term.referenceNumbers
        : undefined,
    productCategory:
      spendBasis === "PRODUCT_CATEGORY" && term.categories?.length
        ? term.categories[0]!
        : null,
    categories:
      spendBasis === "MULTI_CATEGORY" && term.categories?.length
        ? term.categories
        : undefined,
  }
}

function buildVolumeRebateConfig(
  term: PrismaTermWithTiers,
): VolumeRebateConfig {
  const tiers = term.tiers.map((t) => mapTier(t, "count"))
  const hasNegotiated =
    term.negotiatedBaseline !== null && term.negotiatedBaseline !== undefined
  return {
    type: "VOLUME_REBATE",
    method: mapMethod(term.rebateMethod),
    boundaryRule: mapBoundaryRule(term.boundaryRule),
    tiers,
    cptCodes: term.cptCodes ?? [],
    baselineType: mapBaselineType(term.baselineType, hasNegotiated),
    negotiatedBaseline: hasNegotiated
      ? Number(term.negotiatedBaseline)
      : null,
    growthOnly: term.growthOnly ?? false,
    fixedRebatePerOccurrence:
      term.fixedRebatePerOccurrence === null ||
      term.fixedRebatePerOccurrence === undefined
        ? null
        : Number(term.fixedRebatePerOccurrence),
  }
}

function buildTierPriceReductionConfig(
  term: PrismaTermWithTiers,
): TierPriceReductionConfig {
  const tiers = term.tiers.map((t) => mapTier(t, "dollars"))
  const spendBasis = mapSpendBasis(
    term.appliesTo,
    term.categories,
    term.referenceNumbers,
  )
  const trigger = term.priceReductionTrigger === "forward_only"
    ? "FORWARD_ONLY"
    : "RETROACTIVE"
  return {
    type: "TIER_PRICE_REDUCTION",
    boundaryRule: mapBoundaryRule(term.boundaryRule),
    tiers,
    spendBasis,
    trigger,
    referenceNumbers:
      spendBasis === "REFERENCE_NUMBER" && term.referenceNumbers?.length
        ? term.referenceNumbers
        : undefined,
    productCategory:
      spendBasis === "PRODUCT_CATEGORY" && term.categories?.length
        ? term.categories[0]!
        : null,
    categories:
      spendBasis === "MULTI_CATEGORY" && term.categories?.length
        ? term.categories
        : undefined,
  }
}

function buildMarketShareRebateConfig(
  term: PrismaTermWithTiers,
): MarketShareRebateConfig {
  return {
    type: "MARKET_SHARE_REBATE",
    method: mapMethod(term.rebateMethod),
    boundaryRule: mapBoundaryRule(term.boundaryRule),
    tiers: term.tiers.map((t) => mapTier(t, "dollars")),
    marketShareVendorId: term.marketShareVendorId ?? null,
    marketShareCategory: term.marketShareCategory ?? null,
  }
}

function buildCapitatedConfig(
  term: PrismaTermWithTiers,
): CapitatedConfig | null {
  if (term.periodCap === null || term.periodCap === undefined) return null
  return {
    type: "CAPITATED",
    groupedReferenceNumbers: term.groupedReferenceNumbers ?? [],
    periodCap: Number(term.periodCap),
    embeddedRebate:
      term.tiers.length > 0 ? buildSpendRebateConfig(term) : null,
  }
}

export function buildRebateConfigFromPrisma(
  term: PrismaTermWithTiers,
): RebateConfig | null {
  if (term.tiers.length === 0 && term.periodCap === null) {
    return null
  }

  switch (term.termType) {
    case "volume_rebate":
    case "rebate_per_use":
    case "capitated_pricing_rebate":
      return buildVolumeRebateConfig(term)

    case "price_reduction":
      return buildTierPriceReductionConfig(term)

    case "market_share":
    case "market_share_price_reduction":
      return buildMarketShareRebateConfig(term)

    case "capitated_price_reduction":
      return buildCapitatedConfig(term)

    case "carve_out":
      return null

    case "spend_rebate":
    case "po_rebate":
    case "payment_rebate":
    case "compliance_rebate":
    case "fixed_fee":
    case "locked_pricing":
    default:
      return buildSpendRebateConfig(term)
  }
}
