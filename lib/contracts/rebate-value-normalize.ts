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
}

export function normalizeAIRebateValueChecked(
  rebateType: string,
  rebateValue: number | null | undefined,
): CheckedAIRebateValue {
  const v = rebateValue ?? 0
  if (!isPercentRebateType(rebateType)) return { value: v, rejected: null }
  const fraction = v > 1 ? v / 100 : v
  if (fraction > 1) return { value: 0, rejected: v }
  return { value: fraction, rejected: null }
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
