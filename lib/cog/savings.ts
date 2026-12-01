import { roundToCents } from "@/lib/money/round"

export const UOM_MISMATCH_MIN_RATIO = 2
export const UOM_MISMATCH_TOLERANCE = 0.05
export const UOM_MISMATCH_MAX_DRIFT = 0.25
export const MAX_SAVINGS_TO_SPEND_RATIO = 1

export type CogSavingsInput = {
  contractPrice: number | null
  unitCost: number
  quantity: number
}

export type CogSavings = {
  savingsAmount: number | null
  uomMismatch: boolean
}

export function isLikelyUomMismatch(
  contractPrice: number,
  unitCost: number,
): boolean {
  if (!(contractPrice > 0) || !(unitCost > 0)) return false
  const ratio = Math.max(contractPrice / unitCost, unitCost / contractPrice)
  if (ratio < UOM_MISMATCH_MIN_RATIO * (1 - UOM_MISMATCH_TOLERANCE)) return false
  const multiple = Math.round(ratio)
  if (multiple < UOM_MISMATCH_MIN_RATIO) return false
  return (
    Math.abs(ratio - multiple) <=
    Math.min(multiple * UOM_MISMATCH_TOLERANCE, UOM_MISMATCH_MAX_DRIFT)
  )
}

export function computeCogSavings(input: CogSavingsInput): CogSavings {
  const { contractPrice, unitCost, quantity } = input
  if (contractPrice === null || !(contractPrice > 0)) {
    return { savingsAmount: null, uomMismatch: false }
  }
  if (isLikelyUomMismatch(contractPrice, unitCost)) {
    return { savingsAmount: null, uomMismatch: true }
  }
  const extended = unitCost * quantity
  if (!(extended > 0)) return { savingsAmount: null, uomMismatch: false }
  const raw = (contractPrice - unitCost) * quantity
  if (Math.abs(raw) / extended > MAX_SAVINGS_TO_SPEND_RATIO) {
    return { savingsAmount: null, uomMismatch: false }
  }
  return { savingsAmount: roundToCents(raw), uomMismatch: false }
}
