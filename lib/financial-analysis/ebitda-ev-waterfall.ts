export interface EbitdaWaterfallLevers {
  currentEbitda: number
  implantSavings: number
  rebateValue: number
  growthImpact: number
  laborSavings: number
  throughputImpact: number
}

export interface WaterfallStep {
  key: string
  label: string
  value: number
  cumulative: number
  kind: "base" | "delta" | "total"
}

export interface EvImpactPrediction {
  multiple: number
  currentEv: number
  futureEv: number
  incrementalEv: number
  insight: string
}

export interface EbitdaEvWaterfall {
  steps: WaterfallStep[]
  currentEbitda: number
  futureEbitda: number
  totalEbitdaImprovement: number
  ev: EvImpactPrediction
}

export function computeEbitdaEvWaterfall(
  levers: EbitdaWaterfallLevers,
  evMultiple: number,
): EbitdaEvWaterfall {
  const deltas: Array<{ key: string; label: string; value: number }> = [
    { key: "implantSavings", label: "Implant Savings", value: levers.implantSavings },
    { key: "rebateValue", label: "Rebate Value", value: levers.rebateValue },
    { key: "growthImpact", label: "Growth Impact", value: levers.growthImpact },
    { key: "laborSavings", label: "Labor Savings", value: levers.laborSavings },
    {
      key: "throughputImpact",
      label: "Throughput Impact",
      value: levers.throughputImpact,
    },
  ]

  const steps: WaterfallStep[] = []
  let cumulative = levers.currentEbitda
  steps.push({
    key: "currentEbitda",
    label: "Current EBITDA",
    value: levers.currentEbitda,
    cumulative,
    kind: "base",
  })
  for (const d of deltas) {
    cumulative += d.value
    steps.push({ ...d, cumulative, kind: "delta" })
  }
  const futureEbitda = cumulative
  steps.push({
    key: "futureEbitda",
    label: "Future EBITDA",
    value: futureEbitda,
    cumulative: futureEbitda,
    kind: "total",
  })

  const totalEbitdaImprovement = futureEbitda - levers.currentEbitda
  const currentEv = levers.currentEbitda * evMultiple
  const futureEv = futureEbitda * evMultiple
  const incrementalEv = futureEv - currentEv

  return {
    steps,
    currentEbitda: levers.currentEbitda,
    futureEbitda,
    totalEbitdaImprovement,
    ev: {
      multiple: evMultiple,
      currentEv,
      futureEv,
      incrementalEv,
      insight: `Proposed agreement creates approximately ${fmtUsdM(
        incrementalEv,
      )} of enterprise value.`,
    },
  }
}

function fmtUsdM(n: number): string {
  return `$${(n / 1_000_000).toFixed(1)}M`
}
