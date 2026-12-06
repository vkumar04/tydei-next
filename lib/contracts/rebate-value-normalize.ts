const PERCENT_REBATE_TYPES = new Set([
  "percent_of_spend",
])

export function isPercentRebateType(rebateType: string): boolean {
  return PERCENT_REBATE_TYPES.has(rebateType)
}

declare const __percentFractionBrand: unique symbol
export type PercentFraction = number & { [__percentFractionBrand]: true }

export function asPercentFraction(value: number): PercentFraction {
  return value as PercentFraction
}

export function readTierRebateAsFraction(tier: {
  rebateType: string
  rebateValue: unknown
}): PercentFraction {
  return asPercentFraction(Number(tier.rebateValue ?? 0))
}

export function unwrapPercentFraction(value: PercentFraction): number {
  return value as number
}

export function toDisplayRebateValue(
  rebateType: string,
  rebateValue: number,
): number {
  if (!isPercentRebateType(rebateType)) return rebateValue
  return Math.round(rebateValue * 100 * 1_000_000) / 1_000_000
}

export function fromDisplayRebateValue(
  rebateType: string,
  displayValue: number,
): number {
  if (!isPercentRebateType(rebateType)) return displayValue
  return displayValue / 100
}

export interface CheckedAIRebateValue {
  value: number
  rejected: number | null
  subOnePercent: number | null
}

const REBATE_TYPES = new Set([
  "percent_of_spend",
  "fixed_rebate",
  "fixed_rebate_per_unit",
  "per_procedure_rebate",
])

export type ExtractedTierRebateType =
  | "percent_of_spend"
  | "fixed_rebate"
  | "fixed_rebate_per_unit"
  | "per_procedure_rebate"

export function extractedTierRebateType(
  raw: string | null | undefined,
): ExtractedTierRebateType {
  return raw && REBATE_TYPES.has(raw)
    ? (raw as ExtractedTierRebateType)
    : "percent_of_spend"
}

const PER_OCCURRENCE_TERM_TYPES = new Set([
  "volume_rebate",
  "rebate_per_use",
  "capitated_pricing_rebate",
])

const FLAT_PERIOD_TERM_TYPES = new Set([
  "market_share",
  "compliance_rebate",
  "fixed_fee",
  "payment_rebate",
  "po_rebate",
])

export function aiTierRebateTypeForTerm(
  termType: string,
  rawTierRebateType: string | null | undefined,
): ExtractedTierRebateType {
  if (PER_OCCURRENCE_TERM_TYPES.has(termType)) return "per_procedure_rebate"
  if (FLAT_PERIOD_TERM_TYPES.has(termType)) return "fixed_rebate"
  return extractedTierRebateType(rawTierRebateType)
}

export function normalizeAIRebateValueChecked(
  rebateType: string,
  rebateValue: number | null | undefined,
): CheckedAIRebateValue {
  const v = rebateValue ?? 0
  if (!isPercentRebateType(rebateType)) {
    return { value: v, rejected: null, subOnePercent: null }
  }
  const fraction = v / 100
  if (fraction > 1) return { value: 0, rejected: v, subOnePercent: null }
  return { value: fraction, rejected: null, subOnePercent: v > 0 && v < 1 ? v : null }
}

export function normalizeAIRebateValue(
  rebateType: string,
  rebateValue: number | null | undefined,
): number {
  return normalizeAIRebateValueChecked(rebateType, rebateValue).value
}

export function rejectedRebateValueMessage(
  termName: string,
  tierNumber: number | null | undefined,
  rejected: number,
): string {
  return `"${termName}" tier ${tierNumber ?? "?"}: the extracted rebate value ${rejected.toLocaleString("en-US")} is not a valid percentage, so the tier was left at 0%. Enter the right rate, or change the rebate type if it is a dollar amount.`
}

export function subOnePercentRebateMessage(
  termName: string,
  tierNumber: number | null | undefined,
  value: number,
): string {
  const read = value.toLocaleString("en-US", { maximumFractionDigits: 6 })
  const scaled = (value * 100).toLocaleString("en-US", { maximumFractionDigits: 4 })
  return `"${termName}" tier ${tierNumber ?? "?"} rate read as ${read}% (under 1%). If the contract says ${scaled}%, correct the tier.`
}
