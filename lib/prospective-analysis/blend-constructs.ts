export interface DealConstruct {
  current: number
  floor: number
  target: number
  ask: number
  annualVolume: number
  rebatePercent: number
}

export interface BlendedScenario {
  scenarioName: string
  unitPrice: number
  estimatedAnnualVolume: number
  rebatePercent: number
}

export interface BlendedDeal {
  scenarios: BlendedScenario[]
  currentAnnualSpend: number
}

export function blendConstructsToScenarios(
  constructs: DealConstruct[],
): BlendedDeal {
  const valid = constructs.filter((c) => c.annualVolume > 0)
  const totalVolume = valid.reduce((s, c) => s + c.annualVolume, 0)

  const tier = (
    scenarioName: string,
    pick: (c: DealConstruct) => number,
  ): BlendedScenario => {
    const spend = valid.reduce((s, c) => s + pick(c) * c.annualVolume, 0)
    const rebateWeighted = valid.reduce(
      (s, c) => s + c.rebatePercent * pick(c) * c.annualVolume,
      0,
    )
    return {
      scenarioName,
      unitPrice: totalVolume > 0 ? spend / totalVolume : 0,
      estimatedAnnualVolume: totalVolume,
      rebatePercent: spend > 0 ? rebateWeighted / spend : 0,
    }
  }

  const scenarios =
    totalVolume > 0
      ? [
          tier("Floor", (c) => c.floor),
          tier("Target", (c) => c.target),
          tier("Ask", (c) => c.ask),
        ].filter((s) => s.unitPrice > 0)
      : []

  const currentAnnualSpend = valid.reduce(
    (s, c) => s + c.current * c.annualVolume,
    0,
  )

  return { scenarios, currentAnnualSpend }
}
