import {
  payorContractTermContains,
  type PayorContractDate,
} from "./payor-contract-term"
import {
  linkedPayorContract,
  payorContractSelectionForCase,
  sameContractPayor,
  type CasePayorLink,
  type PayorContractSelectionBasis,
  type PayorContractType,
} from "./payor-compatibility"
import type { ReimbursementBasis } from "./reimbursement-basis"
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

export interface ScheduleContractSelection {
  basis: PayorContractSelectionBasis
  ids: ReadonlySet<string>
}

export interface CptRateSchedule {
  rates: Map<string, RateBucket[]>
  multiProcedureRules: ReadonlyMap<string, MultiProcedureRule>
  samePayor: (contractIdA: string, contractIdB: string) => boolean
  contracts: readonly ScheduleContract[]
  contractSelection: (c: CasePayorLink) => ScheduleContractSelection
  compatibleContractIds: (c: CasePayorLink) => ReadonlySet<string>
}

function samePayorPairs(
  contracts: readonly ScheduleContract[],
): (contractIdA: string, contractIdB: string) => boolean {
  const pairs = new Map<string, Set<string>>()
  const link = (from: string, to: string) => {
    const set = pairs.get(from) ?? new Set<string>()
    set.add(to)
    pairs.set(from, set)
  }
  for (let i = 0; i < contracts.length; i++) {
    for (let j = i + 1; j < contracts.length; j++) {
      const a = contracts[i]!
      const b = contracts[j]!
      if (!sameContractPayor(a, b)) continue
      link(a.id, b.id)
      link(b.id, a.id)
    }
  }
  return (a, b) => a === b || (pairs.get(a)?.has(b) ?? false)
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
  const selectionByClass = new Map<string, ScheduleContractSelection>()
  const selectionByLink = new Map<string, ScheduleContractSelection>()
  const contractSelection = (c: CasePayorLink): ScheduleContractSelection => {
    const linked = linkedPayorContract(contracts, c.payorContractId)
    const cache = linked ? selectionByLink : selectionByClass
    const key = linked ? linked.id : (c.payorClass ?? "")
    const cached = cache.get(key)
    if (cached) return cached
    const selected = payorContractSelectionForCase(contracts, c)
    const selection = {
      basis: selected.basis,
      ids: new Set(selected.contracts.map((x) => x.id)),
    }
    cache.set(key, selection)
    return selection
  }
  return {
    rates: schedule,
    multiProcedureRules,
    samePayor: samePayorPairs(contracts),
    contracts,
    contractSelection,
    compatibleContractIds: (c) => contractSelection(c).ids,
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

function laterOf(rateDate: Date | null, termStart: Date | null): number | null {
  if (rateDate && termStart) return Math.max(rateDate.getTime(), termStart.getTime())
  return (rateDate ?? termStart)?.getTime() ?? null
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
    let top = inTerm[0]!
    for (const b of inTerm) if (b.rate > top.rate) top = b
    return { rate: top.rate, datedOn: asOf ? laterOf(null, top.termStart) : null }
  }
  if (asOf) {
    let chosen: RateBucket | undefined
    for (const b of dated) {
      if (b.effectiveFrom! <= asOf) chosen = b
      else break
    }
    return chosen
      ? { rate: chosen.rate, datedOn: laterOf(chosen.effectiveFrom, chosen.termStart) }
      : { rate: dated[0].rate, datedOn: laterOf(null, dated[0].termStart) }
  }
  return { rate: dated[0].rate, datedOn: null }
}

interface ContractPayable {
  contractId: string
  payable: number
  termStart: number | null
  ratesDatedOn: number | null
}

function compareDates(a: number | null, b: number | null): number {
  if (a === b) return 0
  if (a === null) return -1
  if (b === null) return 1
  return a - b
}

function isMoreCurrent(a: ContractPayable, b: ContractPayable): boolean {
  const byTerm = compareDates(a.termStart ?? a.ratesDatedOn, b.termStart ?? b.ratesDatedOn)
  if (byTerm !== 0) return byTerm > 0
  return compareDates(a.ratesDatedOn, b.ratesDatedOn) > 0
}

function standingContracts(
  priced: readonly ContractPayable[],
  samePayor: CptRateSchedule["samePayor"],
): ContractPayable[] {
  return priced.filter(
    (c) =>
      !priced.some(
        (other) =>
          other !== c &&
          samePayor(other.contractId, c.contractId) &&
          isMoreCurrent(other, c),
      ),
  )
}

export interface CaseForReimbursement {
  storedReimbursement: number
  payorClass: string | null
  payorContractId: string | null
  primaryCptCode: string | null
  procedureCptCodes: Array<string | null>
}

export interface CaseReimbursement {
  amount: number
  basis: ReimbursementBasis
  payorContractId: string | null
}

const UNPRICED: CaseReimbursement = { amount: 0, basis: "none", payorContractId: null }

export function resolveCaseReimbursement(
  c: CaseForReimbursement,
  schedule: CptRateSchedule,
  caseDate: Date | null,
  today: Date = new Date(),
): CaseReimbursement {
  if (c.storedReimbursement > 0) {
    return { amount: c.storedReimbursement, basis: "stored", payorContractId: null }
  }
  const selection = schedule.contractSelection(c)
  const allowed = selection.ids
  if (allowed.size === 0) return UNPRICED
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
  const priced: ContractPayable[] = []
  for (const [contractId, lists] of bucketsByContract) {
    const rates: number[] = []
    let ratesDatedOn: number | null = null
    for (const buckets of lists) {
      const found = datedRateAsOf(buckets, caseDate, today)
      if (!found) continue
      rates.push(found.rate)
      if (
        found.datedOn !== null &&
        (ratesDatedOn === null || found.datedOn < ratesDatedOn)
      ) {
        ratesDatedOn = found.datedOn
      }
    }
    const termStart = caseDate ? (lists[0]?.[0]?.termStart?.getTime() ?? null) : null
    const payable = multiProcedurePayable(
      rates,
      schedule.multiProcedureRules.get(contractId) ?? null,
    )
    if (payable <= 0) continue
    priced.push({ contractId, payable, termStart, ratesDatedOn })
  }
  let best: ContractPayable | null = null
  for (const candidate of standingContracts(priced, schedule.samePayor)) {
    if (
      best === null ||
      candidate.payable > best.payable ||
      (candidate.payable === best.payable && candidate.contractId < best.contractId)
    ) {
      best = candidate
    }
  }
  if (best === null) return UNPRICED
  return { amount: best.payable, basis: selection.basis, payorContractId: best.contractId }
}

export function scheduleContractName(
  schedule: Pick<CptRateSchedule, "contracts">,
  payorContractId: string | null,
): string | null {
  if (!payorContractId) return null
  return schedule.contracts.find((c) => c.id === payorContractId)?.payorName ?? null
}

export function pricedCaseFields(r: CaseReimbursement): {
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
} {
  return { totalReimbursement: r.amount, reimbursementBasis: r.basis }
}
