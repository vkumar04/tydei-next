export const RENEWALS_CRITICAL_UNSTARTED_DAYS = 14

export function commitmentAtRiskSublabel(
  atRisk: number,
  withCommitmentData: number,
): string {
  if (atRisk > 0) return "under 80% commitment"
  if (withCommitmentData <= 0) return "no commitment data"
  return `none of ${withCommitmentData} with commitment data under 80%`
}

export interface RenewalWindowCounts {
  overdue: number
  expiring30: number
  expiring60: number
  expiring90: number
  criticalUnstarted: number
}

export interface RenewalsHeadlineInput {
  totalContracts: number | null
  overdue: number
  expiring30: number
  expiring60: number
  expiring90: number
}

export interface RenewalsScopeNoteInput {
  listed: number
  totalContracts: number | null
  windowDays: number
}

export function bucketRenewalWindows(
  daysUntilExpiry: readonly number[],
): RenewalWindowCounts {
  const counts: RenewalWindowCounts = {
    overdue: 0,
    expiring30: 0,
    expiring60: 0,
    expiring90: 0,
    criticalUnstarted: 0,
  }
  for (const d of daysUntilExpiry) {
    if (d < 0) {
      counts.overdue += 1
      counts.criticalUnstarted += 1
    } else if (d <= 30) {
      counts.expiring30 += 1
      if (d <= RENEWALS_CRITICAL_UNSTARTED_DAYS) counts.criticalUnstarted += 1
    } else if (d <= 60) {
      counts.expiring60 += 1
    } else if (d <= 90) {
      counts.expiring90 += 1
    }
  }
  return counts
}

function contracts(n: number): string {
  return `${n} contract${n === 1 ? "" : "s"}`
}

export function renewalsHeadline(input: RenewalsHeadlineInput): string {
  const { totalContracts, overdue } = input
  const upcoming = input.expiring30 + input.expiring60 + input.expiring90

  if (overdue > 0 && upcoming > 0) {
    return `${contracts(overdue)} ${overdue === 1 ? "has" : "have"} already expired and ${upcoming} more ${upcoming === 1 ? "expires" : "expire"} in the next 90 days.`
  }
  if (overdue > 0) {
    return `${contracts(overdue)} ${overdue === 1 ? "has" : "have"} already expired.`
  }
  if (upcoming > 0) {
    return `${contracts(upcoming)} ${upcoming === 1 ? "expires" : "expire"} in the next 90 days.`
  }
  if (totalContracts === null) return "Reviewing your renewal pipeline…"
  if (totalContracts === 0) return "No contracts on file yet."
  return `All ${totalContracts} contracts are more than 90 days from expiration.`
}

export function renewalsScopeNote(input: RenewalsScopeNoteInput): string | null {
  const { listed, totalContracts, windowDays } = input
  if (totalContracts === null || listed >= totalContracts) return null
  return `Showing ${listed} of ${contracts(totalContracts)}: those already expired or up for renewal within ${windowDays} days. Drafts, pending, evergreen, and later-expiring contracts are not listed.`
}
