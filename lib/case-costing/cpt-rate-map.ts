export interface PayorContractRatesRow {
  cptRates: unknown
}

type RawCptRate = {
  cpt?: string
  cptCode?: string
  rate?: unknown
  effectiveDate?: unknown
  effectiveFrom?: unknown
}

export interface RateBucket {
  rate: number
  effectiveFrom: Date | null
}

function parseEffectiveFrom(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  if (typeof raw === "string" && raw.trim()) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

export function buildCptRateSchedule(
  payorContracts: PayorContractRatesRow[],
): Map<string, RateBucket[]> {
  const schedule = new Map<string, RateBucket[]>()
  for (const pc of payorContracts) {
    const rates = Array.isArray(pc.cptRates)
      ? (pc.cptRates as RawCptRate[])
      : []
    for (const r of rates) {
      const code = r.cptCode ?? r.cpt
      if (!code || typeof r.rate !== "number") continue
      const effectiveFrom = parseEffectiveFrom(r.effectiveDate ?? r.effectiveFrom)
      const buckets = schedule.get(code) ?? []
      buckets.push({ rate: r.rate, effectiveFrom })
      schedule.set(code, buckets)
    }
  }
  for (const buckets of schedule.values()) {
    buckets.sort((a, b) => {
      if (a.effectiveFrom && b.effectiveFrom) {
        return a.effectiveFrom.getTime() - b.effectiveFrom.getTime()
      }
      if (!a.effectiveFrom && !b.effectiveFrom) return 0
      return a.effectiveFrom ? 1 : -1
    })
  }
  return schedule
}

export function rateAsOf(
  buckets: RateBucket[] | undefined,
  asOf: Date | null,
): number | undefined {
  if (!buckets || buckets.length === 0) return undefined
  const dated = buckets.filter((b) => b.effectiveFrom)
  if (dated.length === 0) {
    return Math.max(...buckets.map((b) => b.rate))
  }
  if (asOf) {
    let chosen: RateBucket | undefined
    for (const b of dated) {
      if (b.effectiveFrom! <= asOf) chosen = b
      else break
    }
    return (chosen ?? dated[0]).rate
  }
  return dated[0].rate
}

export function buildCptRateMap(
  payorContracts: PayorContractRatesRow[],
): Map<string, number> {
  const schedule = buildCptRateSchedule(payorContracts)
  const flat = new Map<string, number>()
  for (const [code, buckets] of schedule) {
    flat.set(code, Math.max(...buckets.map((b) => b.rate)))
  }
  return flat
}

export interface CaseForReimbursement {
  storedReimbursement: number
  primaryCptCode: string | null
  procedureCptCodes: Array<string | null>
}

export function resolveCaseReimbursement(
  c: CaseForReimbursement,
  schedule: Map<string, RateBucket[]>,
  caseDate: Date | null,
): number {
  if (c.storedReimbursement > 0) return c.storedReimbursement
  let computed = 0
  if (c.primaryCptCode) {
    computed = rateAsOf(schedule.get(c.primaryCptCode), caseDate) ?? 0
  }
  for (const code of c.procedureCptCodes) {
    if (!code) continue
    const rate = rateAsOf(schedule.get(code), caseDate)
    if (rate !== undefined && rate > computed) computed = rate
  }
  return computed
}
