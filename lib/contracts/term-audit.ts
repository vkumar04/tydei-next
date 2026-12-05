export const TERM_DELETED_AUDIT_ACTION = "contract_term.deleted"

interface DecimalLike {
  toString(): string
}

type Numeric = DecimalLike | number | string | null | undefined

export interface AuditableTier {
  tierNumber: number
  tierName?: string | null
  spendMin: Numeric
  spendMax?: Numeric
  volumeMin?: number | null
  volumeMax?: number | null
  marketShareMin?: Numeric
  marketShareMax?: Numeric
  rebateType: string
  rebateValue: Numeric
}

export interface AuditableTerm {
  id: string
  contractId: string
  termName: string
  termType: string
  baselineType: string
  evaluationPeriod: string
  paymentTiming: string
  appliesTo: string
  rebateMethod: string
  effectiveStart: Date | string | null | undefined
  effectiveEnd: Date | string | null | undefined
  volumeType?: string | null
  spendBaseline?: Numeric
  volumeBaseline?: number | null
  growthBaselinePercent?: Numeric
  growthOnly?: boolean
  desiredMarketShare?: Numeric
  minimumPurchaseCommitment?: Numeric
  shortfallHandling?: string | null
  categories?: string[]
  cptCodes?: string[]
  referenceNumbers?: string[]
  tiers?: readonly AuditableTier[]
  products?: readonly { vendorItemNo: string }[]
}

function num(v: Numeric): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function day(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

export type TierAuditSnapshot = {
  tierNumber: number
  tierName: string | null
  spendMin: number | null
  spendMax: number | null
  volumeMin: number | null
  volumeMax: number | null
  marketShareMin: number | null
  marketShareMax: number | null
  rebateType: string
  rebateValue: number | null
}

export function tierAuditSnapshot(tiers: readonly AuditableTier[]): TierAuditSnapshot[] {
  return [...(tiers ?? [])]
    .sort((a, b) => a.tierNumber - b.tierNumber)
    .map((t) => ({
      tierNumber: t.tierNumber,
      tierName: t.tierName ?? null,
      spendMin: num(t.spendMin),
      spendMax: num(t.spendMax),
      volumeMin: t.volumeMin ?? null,
      volumeMax: t.volumeMax ?? null,
      marketShareMin: num(t.marketShareMin),
      marketShareMax: num(t.marketShareMax),
      rebateType: t.rebateType,
      rebateValue: num(t.rebateValue),
    }))
}

export type TermAuditSnapshot = {
  termName: string
  termType: string
  baselineType: string
  evaluationPeriod: string
  paymentTiming: string
  appliesTo: string
  rebateMethod: string
  effectiveStart: string | null
  effectiveEnd: string | null
  volumeType: string | null
  spendBaseline: number | null
  volumeBaseline: number | null
  growthBaselinePercent: number | null
  growthOnly: boolean
  desiredMarketShare: number | null
  minimumPurchaseCommitment: number | null
  shortfallHandling: string | null
  categories: string[]
  cptCodes: string[]
  referenceNumbers: string[]
  scopedItemNumbers: string[]
  tiers: TierAuditSnapshot[]
}

export function termAuditSnapshot(term: AuditableTerm): TermAuditSnapshot {
  return {
    termName: term.termName,
    termType: term.termType,
    baselineType: term.baselineType,
    evaluationPeriod: term.evaluationPeriod,
    paymentTiming: term.paymentTiming,
    appliesTo: term.appliesTo,
    rebateMethod: term.rebateMethod,
    effectiveStart: day(term.effectiveStart),
    effectiveEnd: day(term.effectiveEnd),
    volumeType: term.volumeType ?? null,
    spendBaseline: num(term.spendBaseline),
    volumeBaseline: term.volumeBaseline ?? null,
    growthBaselinePercent: num(term.growthBaselinePercent),
    growthOnly: term.growthOnly ?? false,
    desiredMarketShare: num(term.desiredMarketShare),
    minimumPurchaseCommitment: num(term.minimumPurchaseCommitment),
    shortfallHandling: term.shortfallHandling ?? null,
    categories: [...(term.categories ?? [])],
    cptCodes: [...(term.cptCodes ?? [])],
    referenceNumbers: [...(term.referenceNumbers ?? [])],
    scopedItemNumbers: (term.products ?? []).map((p) => p.vendorItemNo).sort(),
    tiers: tierAuditSnapshot(term.tiers ?? []),
  }
}

export function changedTermFields(
  before: TermAuditSnapshot,
  after: TermAuditSnapshot,
): string[] {
  return (Object.keys(after) as (keyof TermAuditSnapshot)[]).filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  )
}
