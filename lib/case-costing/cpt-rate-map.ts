import {
  payorContractTermContains,
  type PayorContractDate,
} from "./payor-contract-term"
import {
  linkedPayorContract,
  payorContractsForCase,
  payorNameMatches,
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
  payorGroups: ReadonlyMap<string, string>
  contracts: readonly ScheduleContract[]
  compatibleContractIds: (c: CasePayorLink) => ReadonlySet<string>
}

function samePayorGroups(
  contracts: readonly ScheduleContract[],
): Map<string, string> {
  const parent = new Map<string, string>(contracts.map((c) => [c.id, c.id]))
  const root = (id: string): string => {
    let at = id
    while (parent.get(at) !== at) at = parent.get(at) ?? at
    return at
  }
  for (let i = 0; i < contracts.length; i++) {
    for (let j = i + 1; j < contracts.length; j++) {
      const a = contracts[i]!
      const b = contracts[j]!
      if (a.payorType !== b.payorType) continue
      if (!payorNameMatches(a.payorName, b.payorName)) continue
      parent.set(root(b.id), root(a.id))
    }
  }
  return new Map(contracts.map((c) => [c.id, root(c.id)]))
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
  return {
    rates: schedule,
    multiProcedureRules,
    payorGroups: samePayorGroups(contracts),
    contracts,
    compatibleContractIds,
  }
}

export function rateAsOf(
  buckets: RateBucket[] | undefined,
  asOf: Date | null,
  today: Date = new Date(),
): number | undefined {
  return datedRateAsOf(buckets, asOf, today)?.rate
}

interface DatedRate {
  rate: number
  datedOn: number | null
}

function datedRateAsOf(
  buckets: RateBucket[] | undefined,
  asOf: Date | null,
  today: Date,
): DatedRate | undefined {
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
    return { rate: Math.max(...inTerm.map((b) => b.rate)), datedOn: null }
  }
  if (asOf) {
    let chosen: RateBucket | undefined
    for (const b of dated) {
      if (b.effectiveFrom! <= asOf) chosen = b
      else break
    }
    return chosen
      ? { rate: chosen.rate, datedOn: chosen.effectiveFrom!.getTime() }
      : { rate: dated[0].rate, datedOn: null }
  }
  return { rate: dated[0].rate, datedOn: null }
}

interface ContractPayable {
  payable: number
  datedOn: number | null
}

function bestOfSamePayor(contracts: readonly ContractPayable[]): number {
  let latest: number | null = null
  for (const c of contracts) {
    if (c.datedOn !== null && (latest === null || c.datedOn > latest)) latest = c.datedOn
  }
  let best = 0
  for (const c of contracts) {
    if (latest !== null && c.datedOn !== latest) continue
    if (c.payable > best) best = c.payable
  }
  return best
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
  const byPayor = new Map<string, ContractPayable[]>()
  for (const [contractId, lists] of bucketsByContract) {
    const rates: number[] = []
    let datedOn: number | null = null
    for (const buckets of lists) {
      const found = datedRateAsOf(buckets, caseDate, today)
      if (!found) continue
      rates.push(found.rate)
      if (found.datedOn !== null && (datedOn === null || found.datedOn > datedOn)) {
        datedOn = found.datedOn
      }
    }
    const payable = multiProcedurePayable(
      rates,
      schedule.multiProcedureRules.get(contractId) ?? null,
    )
    if (payable <= 0) continue
    const group = schedule.payorGroups.get(contractId) ?? contractId
    const list = byPayor.get(group) ?? []
    list.push({ payable, datedOn })
    byPayor.set(group, list)
  }
  let best = 0
  for (const contracts of byPayor.values()) {
    const payable = bestOfSamePayor(contracts)
    if (payable > best) best = payable
  }
  return best
}
