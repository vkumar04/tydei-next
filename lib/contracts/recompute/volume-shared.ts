export interface VolumeRebateTermLike {
  id: string
  cptCodes: string[]
  vendorId?: string | null
  vendorIds?: string[] | null
  categories?: string[]
  appliesTo?: string | null
  volumeType?: string | null
  rebateMethod: string | null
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

export function termVendorIds(t: VolumeRebateTermLike): string[] {
  return t.vendorIds ?? (t.vendorId ? [t.vendorId] : [])
}
