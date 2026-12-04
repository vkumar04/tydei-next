import { roundToCents } from "@/lib/money/round"
import type { Prisma } from "@/lib/generated/prisma/client"

export const UOM_MISMATCH_MIN_RATIO = 2
export const UOM_MISMATCH_TOLERANCE = 0.05
export const UOM_MISMATCH_MAX_DRIFT = 0.25
export const MAX_SAVINGS_TO_SPEND_RATIO = 1

export type CogSavingsInput = {
  contractPrice: number | null
  unitCost: number
  quantity: number
}

export const SAVINGS_SUPPRESSED_REASONS = ["uom_mismatch", "exceeds_spend"] as const

export type SavingsSuppressedReason = (typeof SAVINGS_SUPPRESSED_REASONS)[number]

export type CogSavings = {
  savingsAmount: number | null
  uomMismatch: boolean
  suppressedReason: SavingsSuppressedReason | null
}

export function toSavingsSuppressedReason(
  value: string | null | undefined,
): SavingsSuppressedReason | null {
  return (SAVINGS_SUPPRESSED_REASONS as readonly string[]).includes(value ?? "")
    ? (value as SavingsSuppressedReason)
    : null
}

export function cogRowPriceDiscrepancyReason(row: {
  savingsAmount: unknown
  savingsSuppressedReason: string | null | undefined
  uomMismatch: boolean | null | undefined
}): SavingsSuppressedReason | null {
  if (row.savingsAmount !== null && row.savingsAmount !== undefined) return null
  return (
    toSavingsSuppressedReason(row.savingsSuppressedReason) ??
    (row.uomMismatch ? "uom_mismatch" : null)
  )
}

export const PRICE_DISCREPANCY_SUPPRESSED_WHERE = {
  savingsAmount: null,
  OR: [
    {
      savingsSuppressedReason: {
        not: null,
        in: [...SAVINGS_SUPPRESSED_REASONS],
      },
    },
    { uomMismatch: true },
  ],
} satisfies Prisma.COGRecordWhereInput

export const SAVINGS_SUPPRESSED_LABEL = "Price discrepancy"

export const SAVINGS_SUPPRESSED_DETAIL: Record<SavingsSuppressedReason, string> = {
  uom_mismatch:
    "Unit mismatch: contract price and unit cost differ by a whole multiple, so the units likely differ (each vs box). Savings are not computed.",
  exceeds_spend:
    "Exceeds spend: the difference between contract price and unit cost is larger than the line's spend, so one of the two prices is likely wrong. Savings are not computed.",
}

export const SAVINGS_SUPPRESSED_SHORT: Record<SavingsSuppressedReason, string> = {
  uom_mismatch: "Unit mismatch",
  exceeds_spend: "Exceeds spend",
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

export function onContractListSavings(input: {
  listPrice: number | null | undefined
  contractPrice: number
  quantity: number
}): number {
  if (input.listPrice === null || input.listPrice === undefined) return 0
  return roundToCents((input.listPrice - input.contractPrice) * input.quantity) + 0
}

export function computeCogSavings(input: CogSavingsInput): CogSavings {
  const { contractPrice, unitCost, quantity } = input
  if (contractPrice === null || !(contractPrice > 0)) {
    return { savingsAmount: null, uomMismatch: false, suppressedReason: null }
  }
  if (isLikelyUomMismatch(contractPrice, unitCost)) {
    return { savingsAmount: null, uomMismatch: true, suppressedReason: "uom_mismatch" }
  }
  const extended = unitCost * quantity
  if (!(extended > 0)) {
    return { savingsAmount: null, uomMismatch: false, suppressedReason: null }
  }
  const raw = (contractPrice - unitCost) * quantity
  if (Math.abs(raw) / extended > MAX_SAVINGS_TO_SPEND_RATIO) {
    return { savingsAmount: null, uomMismatch: false, suppressedReason: "exceeds_spend" }
  }
  return { savingsAmount: roundToCents(raw), uomMismatch: false, suppressedReason: null }
}
