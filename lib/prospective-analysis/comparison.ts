export interface ProposalForComparison {
  id: string
  vendorName: string
  scores: {
    costSavings: number
    priceCompetitiveness: number
    rebateAttainability: number
    lockInRisk: number
    tco: number
    overall: number
  }
  proposedAnnualSpend: number
  proposedRebateRate: number
  termYears: number
  totalProjectedSavings: number
}

type ScoreKey = keyof ProposalForComparison["scores"]

export interface ComparisonResult {
  proposals: ProposalForComparison[]
  bestOnDimension: Record<ScoreKey, string>
  worstOnDimension: Record<ScoreKey, string>
  recommendedProposalId: string | null
  savingsDeltaVsRunnerUp: number | null
}

const SCORE_KEYS: readonly ScoreKey[] = [
  "costSavings",
  "priceCompetitiveness",
  "rebateAttainability",
  "lockInRisk",
  "tco",
  "overall",
] as const

function pickExtreme(
  proposals: ProposalForComparison[],
  key: ScoreKey,
  kind: "max" | "min",
): string {
  let winner = proposals[0]!
  for (let i = 1; i < proposals.length; i++) {
    const candidate = proposals[i]!
    const candidateScore = candidate.scores[key]
    const winnerScore = winner.scores[key]
    const strictlyBetter =
      kind === "max" ? candidateScore > winnerScore : candidateScore < winnerScore
    const tied = candidateScore === winnerScore
    if (strictlyBetter || (tied && candidate.id < winner.id)) {
      winner = candidate
    }
  }
  return winner.id
}

export function compareProposals(
  proposals: ProposalForComparison[],
): ComparisonResult {
  if (proposals.length === 0) {
    const empty = {} as Record<ScoreKey, string>
    return {
      proposals: [],
      bestOnDimension: empty,
      worstOnDimension: empty,
      recommendedProposalId: null,
      savingsDeltaVsRunnerUp: null,
    }
  }

  const bestOnDimension = {} as Record<ScoreKey, string>
  const worstOnDimension = {} as Record<ScoreKey, string>
  for (const key of SCORE_KEYS) {
    bestOnDimension[key] = pickExtreme(proposals, key, "max")
    worstOnDimension[key] = pickExtreme(proposals, key, "min")
  }

  const recommendedProposalId = bestOnDimension.overall

  let savingsDeltaVsRunnerUp: number | null = null
  if (proposals.length >= 2) {
    const ranked = [...proposals].sort((a, b) => {
      if (b.scores.overall !== a.scores.overall) {
        return b.scores.overall - a.scores.overall
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    const recommended = ranked[0]!
    const runnerUp = ranked[1]!
    savingsDeltaVsRunnerUp =
      recommended.totalProjectedSavings - runnerUp.totalProjectedSavings
  }

  return {
    proposals,
    bestOnDimension,
    worstOnDimension,
    recommendedProposalId,
    savingsDeltaVsRunnerUp,
  }
}
