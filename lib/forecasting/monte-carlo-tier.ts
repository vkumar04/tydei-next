import {
  calculateCumulative,
  calculateMarginal,
  type RebateMethodName,
  type TierLike,
} from "@/lib/rebates/calculate"

export interface MonteCarloInput {
  monthlySpend: readonly number[]
  tiers: readonly TierLike[]
  method?: RebateMethodName
  iterations?: number
  seed?: number
}

export interface MonteCarloResult {
  tierProbability: Map<number, number>
  rebateP5: number
  rebateP50: number
  rebateP95: number
  expectedRebate: number
  iterations: number
}

function makePrng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.max(
    0,
    Math.min(sorted.length - 1, Math.floor(p * sorted.length)),
  )
  return sorted[idx]!
}

export function monteCarloTierProbability(
  input: MonteCarloInput,
): MonteCarloResult {
  const iterations = input.iterations ?? 1000
  const method: RebateMethodName = input.method ?? "cumulative"
  const engine = method === "marginal" ? calculateMarginal : calculateCumulative

  const history = input.monthlySpend
  if (history.length === 0 || input.tiers.length === 0) {
    return {
      tierProbability: new Map([[0, 1]]),
      rebateP5: 0,
      rebateP50: 0,
      rebateP95: 0,
      expectedRebate: 0,
      iterations,
    }
  }

  const rng = makePrng(input.seed ?? 1)
  const tierCounts = new Map<number, number>()
  const rebates: number[] = []

  for (let iter = 0; iter < iterations; iter++) {
    let monthlyMeanSum = 0
    for (let m = 0; m < 12; m++) {
      const idx = Math.floor(rng() * history.length)
      monthlyMeanSum += history[idx]!
    }
    const annualSpend = monthlyMeanSum
    const result = engine(Math.max(0, annualSpend), input.tiers as TierLike[])
    tierCounts.set(result.tierAchieved, (tierCounts.get(result.tierAchieved) ?? 0) + 1)
    rebates.push(result.rebateEarned)
  }

  const tierProbability = new Map<number, number>()
  for (const [tier, count] of tierCounts) {
    tierProbability.set(tier, count / iterations)
  }

  rebates.sort((a, b) => a - b)
  const sum = rebates.reduce((s, v) => s + v, 0)
  return {
    tierProbability,
    rebateP5: percentile(rebates, 0.05),
    rebateP50: percentile(rebates, 0.5),
    rebateP95: percentile(rebates, 0.95),
    expectedRebate: sum / rebates.length,
    iterations,
  }
}
