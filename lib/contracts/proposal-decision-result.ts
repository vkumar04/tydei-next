export const PROPOSAL_NOT_PENDING_CODE = "proposal_not_pending"

export const PROPOSAL_NOT_PENDING_MESSAGE =
  "This proposal is no longer pending. The vendor may have withdrawn it, or it was already reviewed. Reload to see its current status."

export type ProposalDecisionResult =
  | { ok: true }
  | { ok: false; error: string; code: typeof PROPOSAL_NOT_PENDING_CODE }

export function proposalNotPendingResult(): ProposalDecisionResult {
  return { ok: false, error: PROPOSAL_NOT_PENDING_MESSAGE, code: PROPOSAL_NOT_PENDING_CODE }
}

export class ProposalNotPendingError extends Error {
  constructor() {
    super(PROPOSAL_NOT_PENDING_MESSAGE)
    this.name = "ProposalNotPendingError"
  }
}
