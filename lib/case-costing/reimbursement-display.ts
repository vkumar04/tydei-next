import { formatCompactCurrency } from "@/lib/formatting"
import type { ReimbursementBasisCounts } from "./priced-margin"

export function compactReimbursement(amount: number): string {
  return formatCompactCurrency(amount, { mDecimals: 2 })
}

const BASIS_COUNT_LABELS: ReadonlyArray<[keyof ReimbursementBasisCounts, string]> = [
  ["stored", "actual"],
  ["linked", "linked"],
  ["name_matched", "name-matched"],
]

export function basisCountsLabel(counts: ReimbursementBasisCounts): string | null {
  const parts = BASIS_COUNT_LABELS.filter(([basis]) => counts[basis] > 0).map(
    ([basis, label]) => `${counts[basis]} ${label}`,
  )
  return parts.length > 0 ? parts.join(" · ") : null
}
