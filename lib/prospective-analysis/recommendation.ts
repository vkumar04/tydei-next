import type { ProposalScores } from "./scoring"

export interface Recommendation {
  verdict: "accept" | "negotiate" | "decline"
  negotiationPoints: string[]
  risks: string[]
}

export interface RecommendationCommitments {
  termYears: number
  exclusivity: boolean
  marketShareCommitment: number | null
  minimumSpendIsHighPct: boolean
}

export const VERDICT_ACCEPT_THRESHOLD = 7.5
export const VERDICT_DECLINE_THRESHOLD = 4
export const VERDICT_ACCEPT_MAX_RISKS = 1
export const VERDICT_DECLINE_MIN_RISKS = 4
export const LOW_SCORE_THRESHOLD = 5
export const TCO_LOW_THRESHOLD = 7
export const HIGH_MARKET_SHARE_THRESHOLD = 70

export const ALWAYS_INCLUDE_POINTS: ReadonlyArray<string> = [
  "Review top 10 SKUs for price alignment",
  "Consider multi-year commitment only for rate lock",
]

export function generateRecommendation(
  scores: ProposalScores,
  commitments: RecommendationCommitments,
): Recommendation {
  const negotiationPoints: string[] = [...ALWAYS_INCLUDE_POINTS]
  const risks: string[] = []

  if (scores.costSavings < LOW_SCORE_THRESHOLD) {
    negotiationPoints.push(
      "Target 5-10% better pricing on high-volume items",
    )
  }

  if (scores.rebateAttainability < LOW_SCORE_THRESHOLD) {
    negotiationPoints.push(
      "Reduce minimum spend threshold to match historic spend",
    )
  }

  if (scores.tco < TCO_LOW_THRESHOLD) {
    negotiationPoints.push(
      "Request net-60 payment terms + price protection clause",
    )
  }

  if (scores.lockInRisk < LOW_SCORE_THRESHOLD) {
    if (commitments.exclusivity) {
      risks.push("Exclusivity clause limits future vendor flexibility")
    }
    if (commitments.termYears > 3) {
      risks.push(
        `Multi-year term (${commitments.termYears}y) — pricing may become uncompetitive`,
      )
    }
    if (
      commitments.marketShareCommitment != null &&
      commitments.marketShareCommitment > HIGH_MARKET_SHARE_THRESHOLD
    ) {
      risks.push(
        `High market-share commitment (${commitments.marketShareCommitment}%) reduces vendor diversity`,
      )
    }
    if (commitments.minimumSpendIsHighPct) {
      risks.push(
        "Minimum spend threshold above 80% of current — hard to exit",
      )
    }
  }

  let verdict: Recommendation["verdict"]
  if (
    scores.overall >= VERDICT_ACCEPT_THRESHOLD &&
    risks.length <= VERDICT_ACCEPT_MAX_RISKS
  ) {
    verdict = "accept"
  } else if (
    scores.overall < VERDICT_DECLINE_THRESHOLD ||
    risks.length >= VERDICT_DECLINE_MIN_RISKS
  ) {
    verdict = "decline"
  } else {
    verdict = "negotiate"
  }

  return { verdict, negotiationPoints, risks }
}
