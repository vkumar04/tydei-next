import { formatCompactCurrency } from "@/lib/formatting"
import {
  formatBasisSplit,
  formatPricedMarginPct,
  hasEstimatedReimbursement,
  type ReimbursementBasisCounts,
  type ReimbursementBasisSplit,
} from "./priced-margin"

export type ReimbursementSplitAmounts = Pick<
  ReimbursementBasisSplit,
  "contractedReimbursement" | "estimatedReimbursement" | "estimatedCaseCount"
>

export function compactReimbursement(amount: number): string {
  return formatCompactCurrency(amount, { mDecimals: 2 })
}

export function reimbursementSplitNote(split: ReimbursementSplitAmounts): string | null {
  return formatBasisSplit(split, compactReimbursement)
}

export function reimbursementHeadline(split: ReimbursementSplitAmounts): string {
  const total = compactReimbursement(
    split.contractedReimbursement + split.estimatedReimbursement,
  )
  const note = reimbursementSplitNote(split)
  return note ? `${total} — ${note}` : total
}

const BASIS_COUNT_LABELS: ReadonlyArray<[keyof ReimbursementBasisCounts, string]> = [
  ["stored", "actual"],
  ["linked", "linked"],
  ["name_matched", "name-matched"],
  ["pooled", "pooled (estimated)"],
]

export function basisCountsLabel(counts: ReimbursementBasisCounts): string | null {
  const parts = BASIS_COUNT_LABELS.filter(([basis]) => counts[basis] > 0).map(
    ([basis, label]) => `${counts[basis]} ${label}`,
  )
  return parts.length > 0 ? parts.join(" · ") : null
}

export function estimatedCasesNote(estimatedCaseCount: number): string | null {
  if (estimatedCaseCount <= 0) return null
  return `${estimatedCaseCount} case${estimatedCaseCount === 1 ? "" : "s"} priced from another payor's contract`
}

export function contractedMarginNote(
  split: Pick<ReimbursementBasisSplit, "contractedMarginPct" | "estimatedCaseCount">,
  decimals = 1,
): string | null {
  if (!hasEstimatedReimbursement(split)) return null
  if (split.contractedMarginPct === null) return "no contracted cases"
  return `${formatPricedMarginPct(split.contractedMarginPct, decimals)} contracted only`
}
