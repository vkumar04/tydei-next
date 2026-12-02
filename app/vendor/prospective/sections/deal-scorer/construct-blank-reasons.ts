export interface BlankReasonConstruct {
  benchmarkId: string | null
  floor: string
  current: string
  annualVolume: string
}

export function computeConstructBlankReasons(
  constructs: BlankReasonConstruct[],
  priceLoadedCount: number,
  usageLoadedCount: number,
): string[] {
  const fromBenchmark = constructs.filter((c) => c.benchmarkId)
  if (fromBenchmark.length === 0) return []
  const reasons: string[] = []
  if (fromBenchmark.some((c) => !c.floor)) {
    reasons.push(
      "Floor needs a Min / Hard Floor or 25th-percentile column, which your benchmark file does not have",
    )
  }
  if (fromBenchmark.some((c) => !c.current)) {
    reasons.push(
      priceLoadedCount > 0
        ? "Current needs a Current price column on the benchmark file, or a price-file row matching the item number — these products have neither"
        : "Current needs a Current price column on the benchmark file, or a price file (none loaded)",
    )
  }
  if (fromBenchmark.some((c) => !c.annualVolume)) {
    reasons.push(
      usageLoadedCount > 0
        ? "Volume needs an Annual units column on the benchmark file, or a usage-file row matching the item number — these products have neither"
        : "Volume needs an Annual units column on the benchmark file, or a usage file (none loaded)",
    )
  }
  return reasons
}
