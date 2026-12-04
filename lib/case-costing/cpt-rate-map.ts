import {
  payorContractTermContains,
  type PayorContractDate,
} from "./payor-contract-term"
import {
  linkedPayorContract,
  payorContractSelectionForCase,
  type CasePayorLink,
  type PayorContractSelectionBasis,
  type PayorContractType,
} from "./payor-compatibility"
import type { ReimbursementBasis } from "./reimbursement-basis"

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
  contracts: readonly ScheduleContract[]
  contractSelection: (c: CasePayorLink) => ScheduleContractSelection
  compatibleContractIds: (c: CasePayorLink) => ReadonlySet<string>
}

export function buildCptRateSchedule(
  payorContracts: readonly PayorContractRatesRow[],
  facilityContracts: readonly ScheduleContract[] = payorContracts,
): CptRateSchedule {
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
      if (a.effectiveFrom && !b.effectiveFrom) return 1
      if (!a.effectiveFrom && b.effectiveFrom) return -1
      const byDate =
        (a.effectiveFrom?.getTime() ?? 0) - (b.effectiveFrom?.getTime() ?? 0)
      return byDate || a.rate - b.rate || a.payorContractId.localeCompare(b.payorContractId)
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
    contracts,
    contractSelection,
    compatibleContractIds: (c) => contractSelection(c).ids,
  }
}

function bucketsInTerm(
  buckets: readonly RateBucket[],
  termDay: Date,
): RateBucket[] {
  return buckets.filter((b) =>
    payorContractTermContains(
      { effectiveDate: b.termStart, expirationDate: b.termEnd },
      termDay,
    ),
  )
}

function bucketAsOf(
  buckets: readonly RateBucket[] | undefined,
  asOf: Date | null,
  today: Date,
): RateBucket | undefined {
  if (!buckets || buckets.length === 0) return undefined
  const inTerm = bucketsInTerm(buckets, asOf ?? today)
  if (inTerm.length === 0) return undefined
  const dated = inTerm.filter((b) => b.effectiveFrom)
  if (dated.length === 0) {
    let top = inTerm[0]!
    for (const b of inTerm) if (b.rate > top.rate) top = b
    return top
  }
  if (asOf) {
    let chosen: RateBucket | undefined
    for (const b of dated) {
      if (b.effectiveFrom! <= asOf) chosen = b
      else break
    }
    return chosen ?? dated[0]
  }
  return dated[0]
}

export function rateAsOf(
  buckets: RateBucket[] | undefined,
  asOf: Date | null,
  today: Date = new Date(),
): number | undefined {
  return bucketAsOf(buckets, asOf, today)?.rate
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
  let best: RateBucket | undefined
  for (const code of codes) {
    const buckets = (schedule.rates.get(code) ?? []).filter((b) =>
      allowed.has(b.payorContractId),
    )
    const found = bucketAsOf(buckets, caseDate, today)
    if (found && found.rate > 0 && (!best || found.rate > best.rate)) best = found
  }
  if (!best) return UNPRICED
  return { amount: best.rate, basis: selection.basis, payorContractId: best.payorContractId }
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
