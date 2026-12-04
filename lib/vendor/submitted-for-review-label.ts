import { formatCurrency } from "@/lib/formatting"

export interface VendorSubmittedForReview {
  count: number
  totalValue: number
}

export function submittedForReviewLabel(submitted: VendorSubmittedForReview): string | null {
  if (submitted.count <= 0) return null
  return `${submitted.count} submitted for review · ${formatCurrency(submitted.totalValue)}`
}
