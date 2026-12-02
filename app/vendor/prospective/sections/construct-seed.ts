export interface ConstructSeedBenchmark {
  currentPrice: number
  annualUnits: number
  minPrice: number
  percentile25: number
  percentile50: number
  nationalAvgPrice: number
}

export interface ConstructSeedFallbacks {
  price?: number
  volume?: number
}

export interface ConstructSeedValues {
  current: string
  floor: string
  target: string
  annualVolume: string
}

function cell(value: number | undefined): string {
  return value != null && value > 0 ? String(value) : ""
}

export function seedConstructFromBenchmark(
  b: ConstructSeedBenchmark,
  fallbacks: ConstructSeedFallbacks = {},
): ConstructSeedValues {
  return {
    current: cell(b.currentPrice > 0 ? b.currentPrice : fallbacks.price),
    annualVolume: cell(b.annualUnits > 0 ? b.annualUnits : fallbacks.volume),
    floor: cell(b.minPrice > 0 ? b.minPrice : b.percentile25),
    target: cell(b.percentile50 > 0 ? b.percentile50 : b.nationalAvgPrice),
  }
}
