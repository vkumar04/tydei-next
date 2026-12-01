import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  AUTO_ACCRUAL_PREFIXES,
  AUTO_TRUE_UP_PREFIX,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { ENGINE_VERSION } from "@/lib/rebates/engine-version"

const dateKey = (d: Date | string): string =>
  new Date(d).toISOString().slice(0, 10)

export function periodKey(start: Date | string, end: Date | string): string {
  return `${dateKey(start)}|${dateKey(end)}`
}

export function termPeriodKey(
  termId: string | null,
  start: Date | string,
  end: Date | string,
): string {
  return `${termId ?? ""}#${periodKey(start, end)}`
}

export interface CollectedLedger {
  totals: Map<string, number>
}

export function emptyCollectedLedger(): CollectedLedger {
  return { totals: new Map() }
}

export function collectedLedgerFromRows(
  rows: readonly {
    termId: string | null
    payPeriodStart: Date | string
    payPeriodEnd: Date | string
    rebateEarned: unknown
  }[],
  legacyTermId: string | null = null,
): CollectedLedger {
  const totals = new Map<string, number>()
  for (const r of rows) {
    const key = termPeriodKey(r.termId ?? legacyTermId, r.payPeriodStart, r.payPeriodEnd)
    totals.set(key, round2((totals.get(key) ?? 0) + Number(r.rebateEarned ?? 0)))
  }
  return { totals }
}

export async function loadPreservedCollectedPeriods(input: {
  contractId: string
  termIds: readonly string[]
  legacyNotesPrefix: string
  legacyTermId?: string | null
  isTieIn?: boolean
}): Promise<CollectedLedger> {
  if (input.isTieIn) return emptyCollectedLedger()
  const legacyTermId = input.legacyTermId ?? null
  const collected = await prisma.rebate.findMany({
    where: {
      contractId: input.contractId,
      collectionDate: { not: null },
      OR: [
        ...(input.termIds.length > 0
          ? [
              {
                termId: { in: [...input.termIds] },
                OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: { startsWith: p } })),
              },
            ]
          : []),
        { termId: null, notes: { startsWith: input.legacyNotesPrefix } },
        ...(legacyTermId === null
          ? [{ termId: null, notes: { startsWith: AUTO_TRUE_UP_PREFIX } }]
          : []),
      ],
    },
    select: {
      termId: true,
      payPeriodStart: true,
      payPeriodEnd: true,
      rebateEarned: true,
    },
  })
  return collectedLedgerFromRows(collected, legacyTermId)
}

export interface AccrualCandidate {
  termId: string | null
  periodStart: Date
  periodEnd: Date
  rebateEarned: number
  emit: boolean
  row: Prisma.RebateCreateManyInput
}

export interface ReconciledAccrual {
  rows: Prisma.RebateCreateManyInput[]
  sumEarned: number
  trueUps: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function money(n: number): string {
  return `$${Math.abs(n).toFixed(2)}`
}

interface LedgerEntry {
  key: string
  termId: string | null
  start: string
  end: string
  amount: number
}

function ledgerEntries(ledger: CollectedLedger): LedgerEntry[] {
  const entries: LedgerEntry[] = []
  for (const [key, amount] of ledger.totals) {
    const hash = key.lastIndexOf("#")
    const [start, end] = key.slice(hash + 1).split("|")
    if (!start || !end) continue
    const term = key.slice(0, hash)
    entries.push({ key, termId: term === "" ? null : term, start, end, amount })
  }
  return entries
}

function dateFromKey(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`)
}

function trueUpRow(input: {
  contractId: string
  facilityId: string
  termId: string | null
  periodStart: Date
  periodEnd: Date
  recomputed: number
  collected: number
}): Prisma.RebateCreateManyInput {
  const delta = round2(input.recomputed - input.collected)
  return {
    contractId: input.contractId,
    facilityId: input.facilityId,
    termId: input.termId,
    rebateEarned: delta,
    rebateCollected: 0,
    payPeriodStart: input.periodStart,
    payPeriodEnd: input.periodEnd,
    collectionDate: null,
    notes: `${AUTO_TRUE_UP_PREFIX}${input.termId ? ` term:${input.termId}` : ""} · recomputed ${money(input.recomputed)} vs collected ${money(input.collected)} → ${delta < 0 ? "−" : "+"}${money(delta)}`,
    engineVersion: ENGINE_VERSION,
    engineWarnings: null,
  }
}

export function reconcileWithCollected(
  candidates: readonly AccrualCandidate[],
  ledger: CollectedLedger,
): ReconciledAccrual {
  const rows: Prisma.RebateCreateManyInput[] = []
  let sumEarned = 0
  let trueUps = 0

  const keyed = candidates.map((c) => ({
    c,
    key: termPeriodKey(c.termId, c.periodStart, c.periodEnd),
    start: dateKey(c.periodStart),
    end: dateKey(c.periodEnd),
  }))
  const candidateKeys = new Set(keyed.map((k) => k.key))
  const loose = ledgerEntries(ledger).filter((e) => !candidateKeys.has(e.key))
  const consumed = new Set<string>()
  const grouped = new Set<number>()

  const containerFor = (k: (typeof keyed)[number]) =>
    loose.find(
      (e) =>
        e.termId === k.c.termId &&
        e.start <= k.start &&
        k.end <= e.end &&
        (e.start !== k.start || e.end !== k.end),
    )

  for (const e of loose) {
    if (e.termId === null) continue
    const members = keyed
      .map((k, i) => ({ k, i }))
      .filter(
        ({ k, i }) =>
          !grouped.has(i) &&
          !ledger.totals.has(k.key) &&
          containerFor(k) === e,
      )
    if (members.length === 0) continue
    for (const { i } of members) grouped.add(i)
    consumed.add(e.key)
    const recomputed = round2(members.reduce((s, { k }) => s + k.c.rebateEarned, 0))
    const delta = round2(recomputed - e.amount)
    if (Math.abs(delta) < 0.005) continue
    const first = members[0].k.c
    rows.push(
      trueUpRow({
        contractId: first.row.contractId,
        facilityId: first.row.facilityId,
        termId: e.termId,
        periodStart: dateFromKey(e.start),
        periodEnd: dateFromKey(e.end),
        recomputed,
        collected: e.amount,
      }),
    )
    sumEarned += delta
    trueUps += 1
  }

  keyed.forEach((k, i) => {
    if (grouped.has(i)) return
    const { c } = k
    const contained = loose.filter(
      (e) =>
        !consumed.has(e.key) &&
        e.termId === c.termId &&
        k.start <= e.start &&
        e.end <= k.end,
    )
    for (const e of contained) consumed.add(e.key)
    const containedTotal = round2(contained.reduce((s, e) => s + e.amount, 0))
    const exact = ledger.totals.get(k.key)

    if (exact !== undefined || contained.length > 0) {
      const recomputed = round2(c.rebateEarned)
      const collected = round2((exact ?? 0) + containedTotal)
      const delta = round2(recomputed - collected)
      if (Math.abs(delta) < 0.005) return
      if (exact === undefined && delta > 0) {
        rows.push({
          ...c.row,
          termId: c.termId,
          rebateEarned: delta,
          rebateCollected: 0,
          notes: `${c.row.notes ?? ""} · less ${money(collected)} collected`,
        })
        sumEarned += delta
        return
      }
      rows.push(
        trueUpRow({
          contractId: c.row.contractId,
          facilityId: c.row.facilityId,
          termId: c.termId,
          periodStart: c.periodStart,
          periodEnd: c.periodEnd,
          recomputed,
          collected,
        }),
      )
      sumEarned += delta
      trueUps += 1
      return
    }
    if (
      c.termId !== null &&
      ledger.totals.has(termPeriodKey(null, c.periodStart, c.periodEnd))
    ) {
      return
    }
    if (!c.emit) return
    rows.push({ ...c.row, termId: c.termId })
    sumEarned += c.rebateEarned
  })
  return { rows, sumEarned, trueUps }
}

export function termAccrualWipe(input: {
  contractId: string
  termPrefix: string
  termId: string
  isTieIn?: boolean
}): Prisma.RebateWhereInput {
  return {
    contractId: input.contractId,
    ...(input.isTieIn ? {} : { collectionDate: null }),
    OR: [
      { notes: { startsWith: input.termPrefix } },
      { termId: input.termId, notes: { startsWith: AUTO_TRUE_UP_PREFIX } },
    ],
  }
}
