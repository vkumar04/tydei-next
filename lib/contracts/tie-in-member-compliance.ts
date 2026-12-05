import { meetsBundleMinimum } from "@/lib/contracts/tie-in-compliance"

export interface TieInMemberInput {
  name: string
  minimumSpend: number
  open: {
    periodStart: string
    periodEnd: string
    qualifyingSpend: number
  } | null
}

export interface TieInMemberCompliance {
  name: string
  minimumSpend: number
  proratedMinimum: number
  currentSpend: number
  metPct: number
  met: boolean
  periodStart: string | null
  periodEnd: string | null
}

export interface TieInComplianceSummary {
  members: TieInMemberCompliance[]
  membersMet: number
  compliant: boolean
  overallCompliance: number
}

const DAY_MS = 86_400_000
const DAYS_PER_YEAR = 365

export function openPeriodDays(periodStart: string, periodEnd: string): number {
  const start = Date.parse(periodStart)
  const end = Date.parse(periodEnd)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0
  return Math.floor((end - start) / DAY_MS) + 1
}

export function prorateAnnualMinimum(
  annualMinimum: number,
  periodStart: string,
  periodEnd: string,
): number {
  if (!(annualMinimum > 0)) return 0
  const days = Math.min(DAYS_PER_YEAR, openPeriodDays(periodStart, periodEnd))
  return (annualMinimum * days) / DAYS_PER_YEAR
}

function metRatio(currentSpend: number, minimumSpend: number): number {
  if (!(minimumSpend > 0)) return 1
  return Math.min(1, Math.max(0, currentSpend) / minimumSpend)
}

export function tieInMemberCompliance(
  inputs: readonly TieInMemberInput[],
): TieInComplianceSummary {
  const members = inputs.map((m) => {
    const currentSpend = m.open ? Math.max(0, m.open.qualifyingSpend) : 0
    const proratedMinimum = m.open
      ? prorateAnnualMinimum(m.minimumSpend, m.open.periodStart, m.open.periodEnd)
      : Math.max(0, m.minimumSpend)
    return {
      name: m.name,
      minimumSpend: m.minimumSpend,
      proratedMinimum,
      currentSpend,
      metPct: metRatio(currentSpend, proratedMinimum) * 100,
      met: meetsBundleMinimum(currentSpend, proratedMinimum),
      periodStart: m.open?.periodStart ?? null,
      periodEnd: m.open?.periodEnd ?? null,
    }
  })
  const membersMet = members.filter((m) => m.met).length
  const overallCompliance =
    members.length > 0
      ? members.reduce((s, m) => s + metRatio(m.currentSpend, m.proratedMinimum), 0) /
        members.length
      : 0
  return {
    members,
    membersMet,
    compliant: members.length > 0 && membersMet === members.length,
    overallCompliance,
  }
}
