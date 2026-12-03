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
  currentSpend: number
  metPct: number
  periodStart: string | null
  periodEnd: string | null
}

export interface TieInComplianceSummary {
  members: TieInMemberCompliance[]
  membersMet: number
  compliant: boolean
  overallCompliance: number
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
    return {
      name: m.name,
      minimumSpend: m.minimumSpend,
      currentSpend,
      metPct: metRatio(currentSpend, m.minimumSpend) * 100,
      periodStart: m.open?.periodStart ?? null,
      periodEnd: m.open?.periodEnd ?? null,
    }
  })
  const membersMet = members.filter((m) => m.metPct >= 100).length
  const overallCompliance =
    members.length > 0
      ? members.reduce((s, m) => s + metRatio(m.currentSpend, m.minimumSpend), 0) /
        members.length
      : 0
  return {
    members,
    membersMet,
    compliant: members.length > 0 && membersMet === members.length,
    overallCompliance,
  }
}
