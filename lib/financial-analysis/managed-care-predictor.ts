import { clamp01 } from "@/lib/math/clamp"

export interface ManagedCareInput {
  caseMixAcuity: number
  outcomesScore: number
  annualCaseVolume: number
  volumeAnchor?: number
  marketStrength: number
}

export interface ManagedCarePrediction {
  lowPct: number
  highPct: number
  midpointPct: number
  insight: string
}

const BASE_PCT = 100
const MAX_LIFT_PCT = 45

export function computeManagedCarePrediction(
  input: ManagedCareInput,
): ManagedCarePrediction {
  const volumeAnchor = input.volumeAnchor ?? 5000
  const volumeScore = clamp01(input.annualCaseVolume / volumeAnchor)

  const strength = clamp01(
    0.3 * clamp01(input.caseMixAcuity) +
      0.3 * clamp01(input.outcomesScore) +
      0.2 * volumeScore +
      0.2 * clamp01(input.marketStrength),
  )

  const midpointPct = BASE_PCT + strength * MAX_LIFT_PCT

  const halfBand = 4 + (1 - strength) * 10
  const lowPct = Math.round(midpointPct - halfBand)
  const highPct = Math.round(midpointPct + halfBand)

  return {
    lowPct,
    highPct,
    midpointPct: Math.round(midpointPct),
    insight: `Facility likely qualifies for ${lowPct}%–${highPct}% Medicare equivalent reimbursement based on comparable facilities.`,
  }
}
