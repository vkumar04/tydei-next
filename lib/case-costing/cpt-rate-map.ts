import {
  payorContractTermContains,
  type PayorContractDate,
} from "./payor-contract-term"
import {
  casePayorProfile,
  compatiblePayorContracts,
  type PayorContractType,
} from "./payor-compatibility"

export interface PayorContractRatesRow {
  id: string
  payorName: string
  payorType: PayorContractType
  cptRates: unknown
  effectiveDate?: PayorContractDate
  expirationDate?: PayorContractDate
}

type RawCptRate = {
  cpt?: string
  cptCode?: string
  rate?: unknown
  effectiveDate?: unknown
  effectiveFrom?: unknown
}

export interface RateBucket {
  payorContractId: string
  payorType: PayorContractType
  payorName: string
  rate: number
  effectiveFrom: Date | null
  termStart: Date | null
  termEnd: Date | null
}

function parseEffectiveFrom(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  if (typeof raw === "string" && raw.trim()) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

interface ScheduleContract {
  id: string
  payorType: PayorContractType
  payorName: string
}

const scheduleContractsCache = new WeakMap<
  Map<string, RateBucket[]>,
  ScheduleContract[]
>()
const compatibleIdsCache = new WeakMap<
  Map<string, RateBucket[]>,
  Map<string, ReadonlySet<string>>
>()

export function buildCptRateSchedule(
  payorContracts: PayorContractRatesRow[],
): Map<string, RateBucket[]> {
  const schedule = new Map<string, RateBucket[]>()
  for (const pc of payorContracts) {
    const termStart = parseEffectiveFrom(pc.effectiveDate)
    const termEnd = parseEffectiveFrom(pc.expirationDate)
    const rates = Array.isArray(pc.cptRates)
      ? (pc.cptRates as RawCptRate[])
      : []
    for (const r of rates) {
      const code = r.cptCode ?? r.cpt
      if (!code || typeof r.rate !== "number") continue
      const effectiveFrom = parseEffectiveFrom(r.effectiveDate ?? r.effectiveFrom)
      const buckets = schedule.get(code) ?? []
      buckets.push({
        payorContractId: pc.id,
        payorType: pc.payorType,
        payorName: pc.payorName,
        rate: r.rate,
        effectiveFrom,
        termStart,
        termEnd,
      })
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
  scheduleContractsCache.set(
    schedule,
    payorContracts.map((pc) => ({
      id: pc.id,
      payorType: pc.payorType,
      payorName: pc.payorName,
    })),
  )
  return schedule
}

export function rateAsOf(
  buckets: RateBucket[] | undefined,
  asOf: Date | null,
  today: Date = new Date(),
): number | undefined {
  if (!buckets || buckets.length === 0) return undefined
  const termDay = asOf ?? today
  const inTerm = buckets.filter((b) =>
    payorContractTermContains(
      { effectiveDate: b.termStart, expirationDate: b.termEnd },
      termDay,
    ),
  )
  if (inTerm.length === 0) return undefined
  const dated = inTerm.filter((b) => b.effectiveFrom)
  if (dated.length === 0) {
    return Math.max(...inTerm.map((b) => b.rate))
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

function scheduleContracts(
  schedule: Map<string, RateBucket[]>,
): ScheduleContract[] {
  const cached = scheduleContractsCache.get(schedule)
  if (cached) return cached
  const byId = new Map<string, ScheduleContract>()
  for (const buckets of schedule.values()) {
    for (const b of buckets) {
      if (!byId.has(b.payorContractId)) {
        byId.set(b.payorContractId, {
          id: b.payorContractId,
          payorType: b.payorType,
          payorName: b.payorName,
        })
      }
    }
  }
  const contracts = [...byId.values()]
  scheduleContractsCache.set(schedule, contracts)
  return contracts
}

function compatibleContractIds(
  schedule: Map<string, RateBucket[]>,
  payorClass: string | null,
): ReadonlySet<string> {
  const key = payorClass ?? ""
  let perSchedule = compatibleIdsCache.get(schedule)
  if (!perSchedule) {
    perSchedule = new Map()
    compatibleIdsCache.set(schedule, perSchedule)
  }
  const cached = perSchedule.get(key)
  if (cached) return cached
  const ids = new Set(
    compatiblePayorContracts(
      scheduleContracts(schedule),
      casePayorProfile(payorClass),
    ).map((c) => c.id),
  )
  perSchedule.set(key, ids)
  return ids
}

export interface CaseForReimbursement {
  storedReimbursement: number
  payorClass: string | null
  primaryCptCode: string | null
  procedureCptCodes: Array<string | null>
}

export function resolveCaseReimbursement(
  c: CaseForReimbursement,
  schedule: Map<string, RateBucket[]>,
  caseDate: Date | null,
  today: Date = new Date(),
): number {
  if (c.storedReimbursement > 0) return c.storedReimbursement
  const allowed = compatibleContractIds(schedule, c.payorClass)
  if (allowed.size === 0) return 0
  const bucketsFor = (code: string) =>
    schedule.get(code)?.filter((b) => allowed.has(b.payorContractId))
  let computed = 0
  if (c.primaryCptCode) {
    computed = rateAsOf(bucketsFor(c.primaryCptCode), caseDate, today) ?? 0
  }
  for (const code of c.procedureCptCodes) {
    if (!code) continue
    const rate = rateAsOf(bucketsFor(code), caseDate, today)
    if (rate !== undefined && rate > computed) computed = rate
  }
  return computed
}
