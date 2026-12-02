export type MergedContract = {
  id: string
  contractId: string | null
  name: string
  source: "system" | "vendor"
  status:
    | "active"
    | "expired"
    | "expiring"
    | "pending"
    | "draft"
    | "rejected"
    | "revision_requested"
  vendor: { id: string; name: string }
  contractType: string
  facilityId: string | null
  facilities: string[]
  effectiveDate: Date | null
  expirationDate: Date | null
  totalValue: number
  score: number | null
}

export function mapPendingStatus(
  status:
    | "draft"
    | "submitted"
    | "approved"
    | "rejected"
    | "revision_requested"
    | "withdrawn",
): MergedContract["status"] | null {
  switch (status) {
    case "submitted":
      return "pending"
    case "approved":
      return "active"
    case "rejected":
      return "rejected"
    case "revision_requested":
      return "revision_requested"
    case "draft":
      return "draft"
    case "withdrawn":
      return null
  }
}
