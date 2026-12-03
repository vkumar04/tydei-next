export type ReimbursementBasis =
  | "stored"
  | "linked"
  | "name_matched"
  | "pooled"
  | "none"

export type ReimbursementBasisKind = "contracted" | "estimated" | "unpriced"

export function reimbursementBasisKind(
  amount: number,
  basis: ReimbursementBasis,
): ReimbursementBasisKind {
  if (!Number.isFinite(amount) || amount <= 0) return "unpriced"
  return basis === "pooled" ? "estimated" : "contracted"
}

export const REIMBURSEMENT_BASIS_LABELS: Record<ReimbursementBasis, string> = {
  stored: "Actual",
  linked: "Linked",
  name_matched: "Name-matched",
  pooled: "Estimated",
  none: "Unpriced",
}

export function reimbursementBasisDescription(
  basis: ReimbursementBasis,
  contractName: string | null | undefined,
): string {
  switch (basis) {
    case "stored":
      return "Reimbursement recorded on the case"
    case "linked":
      return contractName
        ? `Priced from the linked contract, ${contractName}`
        : "Priced from the linked payor contract"
    case "name_matched":
      return contractName
        ? `Priced from ${contractName}, matched to the case's payor by name`
        : "Priced from a contract matched to the case's payor by name"
    case "pooled":
      return contractName
        ? `Estimated from ${contractName}: the case's payor could not be matched to a single contract of its own`
        : "Estimated from a pooled contract: the case's payor could not be matched to a single contract of its own"
    case "none":
      return "No reimbursement could be resolved"
  }
}

export function estimatedFromLabel(contractName: string | null | undefined): string {
  return contractName ? `estimated from ${contractName}` : "estimated"
}
