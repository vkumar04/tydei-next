import { clamp } from "@/lib/math/clamp"

export interface ProposalInput {
  proposedAnnualSpend: number
  currentSpend: number
  priceVsMarket: number
  minimumSpend: number
  proposedRebateRate: number
  termYears: number
  exclusivity: boolean
  marketShareCommitment: number | null
  minimumSpendIsHighPct: boolean
  priceProtection: boolean
  paymentTermsNet60Or90: boolean
  volumeDiscountAbove5Percent: boolean
}

export interface ProposalScores {
  costSavings: number
  priceCompetitiveness: number
  rebateAttainability: number
  lockInRisk: number
  tco: number
  overall: number
}

export const SCORE_WEIGHTS = {
  costSavings: 0.3,
  priceCompetitiveness: 0.2,
  rebateAttainability: 0.2,
  lockInRisk: 0.15,
  tco: 0.15,
} as const

export function calculateProposalScores(input: ProposalInput): ProposalScores {
  const costSavings =
    input.currentSpend > 0
      ? clamp(
          (((input.currentSpend - input.proposedAnnualSpend) /
            input.currentSpend) *
            100) /
            2,
          0,
          10,
        )
      : 0

  const priceCompetitiveness = clamp(5 + input.priceVsMarket / 4, 0, 10)

  const rebateAttainability =
    input.minimumSpend > 0
      ? clamp((input.currentSpend / input.minimumSpend) * 5, 0, 10)
      : 10

  const lockInPenalty =
    (input.termYears > 3 ? 2 : 0) +
    (input.exclusivity ? 3 : 0) +
    (input.marketShareCommitment != null && input.marketShareCommitment > 70
      ? 2
      : 0) +
    (input.minimumSpendIsHighPct ? 2 : 0)
  const lockInRisk = Math.max(0, 10 - lockInPenalty)

  const tco = Math.min(
    10,
    6 +
      (input.priceProtection ? 2 : 0) +
      (input.paymentTermsNet60Or90 ? 1 : 0) +
      (input.volumeDiscountAbove5Percent ? 1 : 0),
  )

  const overall =
    SCORE_WEIGHTS.costSavings * costSavings +
    SCORE_WEIGHTS.priceCompetitiveness * priceCompetitiveness +
    SCORE_WEIGHTS.rebateAttainability * rebateAttainability +
    SCORE_WEIGHTS.lockInRisk * lockInRisk +
    SCORE_WEIGHTS.tco * tco

  return {
    costSavings,
    priceCompetitiveness,
    rebateAttainability,
    lockInRisk,
    tco,
    overall,
  }
}
