export type ReimbursementBasis = "stored" | "linked" | "pooled" | "none"

export const REIMBURSEMENT_BASIS_LABELS: Record<ReimbursementBasis, string> = {
  stored: "Actual",
  linked: "Linked",
  pooled: "Contract rate",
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
    case "pooled":
      return contractName
        ? `Highest CPT rate across the facility's payor contracts, from ${contractName}`
        : "Highest CPT rate across the facility's payor contracts"
    case "none":
      return "No reimbursement could be resolved"
  }
}
