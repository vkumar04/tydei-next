import {
  payorContractTermContains,
  type PayorContractDate,
} from "./payor-contract-term"
import {
  linkedPayorContract,
  payorContractsForCase,
  type CasePayorLink,
  type PayorContractType,
} from "./payor-compatibility"
import {
  multiProcedurePayable,
  parseMultiProcedureRule,
  type MultiProcedureRule,
} from "./multi-procedure-rule"

export interface PayorContractRatesRow {
  id: string
  payorName: string
  payorType: PayorContractType
  cptRates: unknown
  multiProcedureRule?: unknown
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

export interface ScheduleContract {
  id: string
  payorType: PayorContractType
  payorName: string
}

export interface CptRateSchedule {
  rates: Map<string, RateBucket[]>
  multiProcedureRules: ReadonlyMap<string, MultiProcedureRule>
  contracts: readonly ScheduleContract[]
  compatibleContractIds: (c: CasePayorLink) => ReadonlySet<string>
}

export function buildCptRateSchedule(
  payorContracts: readonly PayorContractRatesRow[],
  facilityContracts: readonly ScheduleContract[] = payorContracts,
): CptRateSchedule {
  const schedule = new Map<string, RateBucket[]>()
  const multiProcedureRules = new Map<string, MultiProcedureRule>()
  for (const pc of payorContracts) {
    const rule = parseMultiProcedureRule(pc.multiProcedureRule)
    if (rule) multiProcedureRules.set(pc.id, rule)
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
  const contracts = facilityContracts.map((pc) => ({
    id: pc.id,
    payorType: pc.payorType,
    payorName: pc.payorName,
  }))
  const compatibleByClass = new Map<string, ReadonlySet<string>>()
  const compatibleByLink = new Map<string, ReadonlySet<string>>()
  const compatibleContractIds = (c: CasePayorLink) => {
    const linked = linkedPayorContract(contracts, c.payorContractId)
    const cache = linked ? compatibleByLink : compatibleByClass
    const key = linked ? linked.id : (c.payorClass ?? "")
    const cached = cache.get(key)
    if (cached) return cached
    const ids = new Set(payorContractsForCase(contracts, c).map((x) => x.id))
    cache.set(key, ids)
    return ids
  }
  return { rates: schedule, multiProcedureRules, contracts, compatibleContractIds }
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

export interface CaseForReimbursement {
  storedReimbursement: number
  payorClass: string | null
  payorContractId: string | null
  primaryCptCode: string | null
  procedureCptCodes: Array<string | null>
}

export function resolveCaseReimbursement(
  c: CaseForReimbursement,
  schedule: CptRateSchedule,
  caseDate: Date | null,
  today: Date = new Date(),
): number {
  if (c.storedReimbursement > 0) return c.storedReimbursement
  const allowed = schedule.compatibleContractIds(c)
  if (allowed.size === 0) return 0
  const codes = new Set<string>()
  if (c.primaryCptCode) codes.add(c.primaryCptCode)
  for (const code of c.procedureCptCodes) {
    if (code) codes.add(code)
  }
  const bucketsByContract = new Map<string, RateBucket[][]>()
  for (const code of codes) {
    const perContract = new Map<string, RateBucket[]>()
    for (const b of schedule.rates.get(code) ?? []) {
      if (!allowed.has(b.payorContractId)) continue
      const list = perContract.get(b.payorContractId) ?? []
      list.push(b)
      perContract.set(b.payorContractId, list)
    }
    for (const [contractId, buckets] of perContract) {
      const lists = bucketsByContract.get(contractId) ?? []
      lists.push(buckets)
      bucketsByContract.set(contractId, lists)
    }
  }
  let best = 0
  for (const [contractId, lists] of bucketsByContract) {
    const rates: number[] = []
    for (const buckets of lists) {
      const rate = rateAsOf(buckets, caseDate, today)
      if (rate !== undefined) rates.push(rate)
    }
    const payable = multiProcedurePayable(
      rates,
      schedule.multiProcedureRules.get(contractId) ?? null,
    )
    if (payable > best) best = payable
  }
  return best
}
