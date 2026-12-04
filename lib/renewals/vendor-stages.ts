import { CONTRACT_EXPIRING_WINDOW_DAYS } from "@/lib/contracts/lifecycle-status"

const NEAR_WINDOW_DAYS = CONTRACT_EXPIRING_WINDOW_DAYS
export const VENDOR_RENEWAL_FAR_WINDOW_DAYS = 180
const FAR_WINDOW_DAYS = VENDOR_RENEWAL_FAR_WINDOW_DAYS

export type VendorRenewalStage =
  | "expired"
  | "due_90"
  | "due_180"
  | "beyond_180"

export type VendorRenewalStageFilter = VendorRenewalStage | "all"

export const VENDOR_RENEWAL_STAGES: readonly {
  value: VendorRenewalStage
  label: string
}[] = [
  { value: "due_180", label: "Upcoming" },
  { value: "due_90", label: "In Progress" },
  { value: "beyond_180", label: "Healthy" },
  { value: "expired", label: "Expired" },
]

export const VENDOR_RENEWAL_STAGE_LABEL: Record<VendorRenewalStage, string> =
  Object.fromEntries(
    VENDOR_RENEWAL_STAGES.map((s) => [s.value, s.label]),
  ) as Record<VendorRenewalStage, string>

export const DEFAULT_VENDOR_RENEWAL_STAGE: VendorRenewalStage = "due_180"

export const VENDOR_RENEWAL_AT_RISK_LABEL = "At-Risk"

export function vendorRenewalStage(c: {
  daysUntilExpiry: number
  status: string
}): VendorRenewalStage {
  if (c.daysUntilExpiry < 0 || c.status === "expired") return "expired"
  if (c.daysUntilExpiry <= NEAR_WINDOW_DAYS) return "due_90"
  if (c.daysUntilExpiry <= FAR_WINDOW_DAYS) return "due_180"
  return "beyond_180"
}

export function countVendorRenewalStages(
  contracts: readonly { daysUntilExpiry: number; status: string }[],
): Record<VendorRenewalStageFilter, number> {
  const counts: Record<VendorRenewalStageFilter, number> = {
    all: contracts.length,
    expired: 0,
    due_90: 0,
    due_180: 0,
    beyond_180: 0,
  }
  for (const c of contracts) counts[vendorRenewalStage(c)] += 1
  return counts
}

export function expiringWithin90Days(
  contracts: readonly { daysUntilExpiry: number }[],
): number {
  return contracts.filter((c) => c.daysUntilExpiry >= 0 && c.daysUntilExpiry <= NEAR_WINDOW_DAYS)
    .length
}
