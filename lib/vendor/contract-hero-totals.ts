import { EXPIRING_SEVERITY_MEDIUM_DAYS } from "@/lib/contracts/lifecycle-status"

export const VENDOR_EXPIRING_SOON_WINDOW_DAYS = EXPIRING_SEVERITY_MEDIUM_DAYS

export const IN_FLIGHT_SUBMISSION_STATUSES = [
  "draft",
  "submitted",
  "revision_requested",
] as const

export const PENDING_REVIEW_STATUSES = ["submitted", "revision_requested"] as const

export interface HeroPortfolio {
  contractCount: number
  totalValue: number
  facilities: { id: string }[]
}

export interface HeroSubmission {
  pendingStatus: string
  totalValue: unknown
  facility?: { id: string } | null
}

export interface VendorContractHeroTotals {
  totalContracts: number
  totalValue: number
  facilitiesServed: number
  pendingReview: number
}

function isOneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value)
}

export function vendorContractHeroTotals(
  portfolio: HeroPortfolio | null | undefined,
  submissions: readonly HeroSubmission[],
): VendorContractHeroTotals {
  const inFlight = submissions.filter((s) =>
    isOneOf(IN_FLIGHT_SUBMISSION_STATUSES, s.pendingStatus),
  )
  const facilityIds = new Set<string>(
    (portfolio?.facilities ?? []).map((f) => f.id),
  )
  for (const s of inFlight) {
    if (s.facility?.id) facilityIds.add(s.facility.id)
  }
  return {
    totalContracts: (portfolio?.contractCount ?? 0) + inFlight.length,
    totalValue:
      (portfolio?.totalValue ?? 0) +
      inFlight.reduce((sum, s) => sum + Number(s.totalValue ?? 0), 0),
    facilitiesServed: facilityIds.size,
    pendingReview: submissions.filter((s) =>
      isOneOf(PENDING_REVIEW_STATUSES, s.pendingStatus),
    ).length,
  }
}
