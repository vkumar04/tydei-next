export const NEW_PROPOSAL_SESSION = "new"

export function builderSessionKey(
  editingProposalId: string | null | undefined,
  sessionNonce: number,
): string {
  return `${editingProposalId ?? NEW_PROPOSAL_SESSION}:${sessionNonce}`
}

export type ProposalPersistTarget =
  | { mode: "update"; proposalId: string }
  | { mode: "create" }

export function resolveProposalPersistTarget(
  editingProposalId: string | null | undefined,
  boundProposalId: string | null | undefined,
): ProposalPersistTarget {
  const proposalId = editingProposalId ?? boundProposalId ?? null
  return proposalId ? { mode: "update", proposalId } : { mode: "create" }
}
