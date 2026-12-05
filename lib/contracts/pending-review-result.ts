export const STALE_REVIEW_MESSAGE =
  "This submission changed since you opened it. Reload to review the latest version."

export const STALE_REVIEW_CODE = "stale_review"

export class StaleReviewError extends Error {
  constructor(message: string = STALE_REVIEW_MESSAGE) {
    super(message)
    this.name = "StaleReviewError"
  }
}

export const TIE_IN_LINK_CODE = "tie_in_link"

export const READ_ONLY_CODE = "read_only"

export type PendingReviewRefusalCode =
  | typeof STALE_REVIEW_CODE
  | typeof TIE_IN_LINK_CODE
  | typeof READ_ONLY_CODE

export type PendingReviewRefusal = { ok: false; error: string; code: PendingReviewRefusalCode }

export type PendingReviewResult<T> = { ok: true; data: T } | PendingReviewRefusal

export function staleReviewResult(err: StaleReviewError): {
  ok: false
  error: string
  code: typeof STALE_REVIEW_CODE
} {
  return { ok: false, error: err.message, code: STALE_REVIEW_CODE }
}

export function tieInLinkRefusal(message: string): PendingReviewRefusal {
  return { ok: false, error: message, code: TIE_IN_LINK_CODE }
}

export function readOnlyRefusal(message: string): PendingReviewRefusal {
  return { ok: false, error: message, code: READ_ONLY_CODE }
}
