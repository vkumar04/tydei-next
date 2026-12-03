export interface VolumeRebateTermLike {
  id: string
  cptCodes: string[]
  vendorId?: string | null
  vendorIds?: string[] | null
  categories?: string[]
  appliesTo?: string | null
  volumeType?: string | null
  rebateMethod: string | null
  volumeBaseline?: number | null
  growthOnly?: boolean | null
  evaluationPeriod: string | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: unknown
    spendMax: unknown
    volumeMin?: number | null
    volumeMax?: number | null
    rebateValue: unknown
    rebateType?: string | null
  }>
}

export function volumeGrowthBaseline(
  term: Pick<VolumeRebateTermLike, "volumeBaseline" | "growthOnly">,
  coverage: number = 1,
): number {
  if (term.growthOnly !== true) return 0
  const baseline = Number(term.volumeBaseline ?? 0)
  if (!Number.isFinite(baseline) || baseline <= 0) return 0
  return baseline * Math.min(1, Math.max(0, coverage))
}

export function termVendorIds(t: VolumeRebateTermLike): string[] {
  return t.vendorIds ?? (t.vendorId ? [t.vendorId] : [])
}
