export const STALE_REVIEW_MESSAGE =
  "This submission changed since you opened it. Reload to review the latest version."

export const STALE_REVIEW_CODE = "stale_review"

export class StaleReviewError extends Error {
  constructor(message: string = STALE_REVIEW_MESSAGE) {
    super(message)
    this.name = "StaleReviewError"
  }
}

export type PendingReviewResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code: typeof STALE_REVIEW_CODE }

export function staleReviewResult(err: StaleReviewError): {
  ok: false
  error: string
  code: typeof STALE_REVIEW_CODE
} {
  return { ok: false, error: err.message, code: STALE_REVIEW_CODE }
}
