export interface DynamicRebateTier {
  name: string
  minimumSpend: number
  rate: number
}

export interface GenerateDynamicRebateTiersInput {
  baselineSpend: number
  proposedRebateRate: number
}

function roundToNearestThousand(value: number): number {
  return Math.round(value / 1000) * 1000
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function generateDynamicRebateTiers(
  input: GenerateDynamicRebateTiersInput,
): DynamicRebateTier[] {
  const { baselineSpend, proposedRebateRate } = input

  return [
    {
      name: "Base",
      minimumSpend: 0,
      rate: round2(proposedRebateRate * 0.25),
    },
    {
      name: "Mid",
      minimumSpend: roundToNearestThousand(baselineSpend * 0.6),
      rate: round2(proposedRebateRate * 0.6),
    },
    {
      name: "Target",
      minimumSpend: roundToNearestThousand(baselineSpend * 1.2),
      rate: proposedRebateRate,
    },
  ]
}
