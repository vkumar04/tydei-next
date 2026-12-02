import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  AUTO_ACCRUAL_PREFIX,
  AUTO_ACCRUAL_PREFIXES,
  AUTO_TRUE_UP_PREFIX,
  engineAccrualPrefixOf,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { ENGINE_VERSION } from "@/lib/rebates/engine-version"
import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"
import { escapedStartsWith } from "@/lib/db/insensitive-equals"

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
  contractId?: string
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
                OR: AUTO_ACCRUAL_PREFIXES.map((p) => ({ notes: escapedStartsWith(p) })),
              },
            ]
          : []),
        { termId: null, notes: escapedStartsWith(input.legacyNotesPrefix) },
        ...(legacyTermId === null
          ? [{ termId: null, notes: escapedStartsWith(AUTO_TRUE_UP_PREFIX) }]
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
  return {
    ...collectedLedgerFromRows(collected, legacyTermId),
    contractId: input.contractId,
  }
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

function overlaps(
  a: { start: string; end: string },
  b: { start: string; end: string },
): boolean {
  return a.start <= b.end && b.start <= a.end
}

function spanDays(start: string, end: string): number {
  return Math.round((dateFromKey(end).getTime() - dateFromKey(start).getTime()) / 86_400_000) + 1
}

function distinctDays(ranges: readonly { start: string; end: string }[]): number {
  const sorted = [...ranges].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
  let total = 0
  let cur: { start: string; end: string } | null = null
  for (const r of sorted) {
    if (cur && dateFromKey(r.start).getTime() <= dateFromKey(cur.end).getTime() + 86_400_000) {
      if (r.end > cur.end) cur = { start: cur.start, end: r.end }
      continue
    }
    if (cur) total += spanDays(cur.start, cur.end)
    cur = { ...r }
  }
  if (cur) total += spanDays(cur.start, cur.end)
  return total
}

function sideSpan(
  items: readonly { start: string; end: string }[],
): { start: string; end: string } | null {
  if (items.length === 0) return null
  return items.reduce((m, k) => ({
    start: k.start < m.start ? k.start : m.start,
    end: k.end > m.end ? k.end : m.end,
  }))
}

export function reconcileWithCollected(
  candidates: readonly AccrualCandidate[],
  ledger: CollectedLedger,
  asOf: Date = new Date(),
): ReconciledAccrual {
  const rows: Prisma.RebateCreateManyInput[] = []
  let sumEarned = 0
  let trueUps = 0

  const keyed = candidates.map((c) => ({
    c,
    start: dateKey(c.periodStart),
    end: dateKey(c.periodEnd),
  }))
  const entries = ledgerEntries(ledger)
  const entryNode = (j: number) => keyed.length + j

  const parent = Array.from({ length: keyed.length + entries.length }, (_, i) => i)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root]
    while (parent[i] !== root) {
      const next = parent[i]
      parent[i] = root
      i = next
    }
    return root
  }
  const linked = entries.map(() => false)
  const ambiguous = entries.map(() => false)
  entries.forEach((e, j) => {
    const overlapping = keyed.flatMap((k, i) =>
      (e.termId === null || e.termId === k.c.termId) && overlaps(e, k) ? [i] : [],
    )
    ambiguous[j] =
      e.termId === null && new Set(overlapping.map((i) => keyed[i].c.termId)).size > 1
    for (const i of overlapping) {
      parent[find(entryNode(j))] = find(i)
      linked[j] = true
    }
  })

  entries.forEach((e, j) => {
    if (linked[j]) return
    console.error("[reconcileWithCollected] collected entry overlaps no recomputed period", {
      contractId: ledger.contractId ?? keyed[0]?.c.row.contractId ?? null,
      termId: e.termId,
      periodStart: e.start,
      periodEnd: e.end,
      collected: e.amount,
      ambiguous: ambiguous[j],
    })
  })

  const groups = new Map<number, { cands: number[]; ents: number[] }>()
  const groupOf = (node: number) => {
    const root = find(node)
    let g = groups.get(root)
    if (!g) {
      g = { cands: [], ents: [] }
      groups.set(root, g)
    }
    return g
  }
  keyed.forEach((_, i) => groupOf(i).cands.push(i))
  entries.forEach((_, j) => {
    if (linked[j]) groupOf(entryNode(j)).ents.push(j)
  })

  const asOfMs = asOf.getTime()
  const isOpenCand = (i: number) => keyed[i].c.periodEnd.getTime() > asOfMs

  const emitAsComputed = (cands: readonly number[]) => {
    for (const i of cands) {
      const { c } = keyed[i]
      if (!c.emit) continue
      rows.push({ ...c.row, termId: c.termId })
      sumEarned += c.rebateEarned
    }
  }

  const net = (cands: readonly number[], ents: readonly number[], open: boolean) => {
    const first = keyed[cands[0]]
    const candidateStart = cands.reduce(
      (m, i) => (keyed[i].start < m ? keyed[i].start : m),
      first.start,
    )
    const candidateEnd = cands.reduce(
      (m, i) => (keyed[i].end > m ? keyed[i].end : m),
      first.end,
    )
    const span = () => {
      if (open) return { start: candidateStart, end: candidateEnd }
      const bounds = [...cands.map((i) => keyed[i]), ...ents.map((j) => entries[j])]
      const start = bounds.reduce((m, b) => (b.start < m ? b.start : m), first.start)
      const end = bounds.reduce((m, b) => (b.end > m ? b.end : m), first.end)
      return { start, end: end > candidateEnd ? candidateEnd : end }
    }
    const multiTerm =
      ents.some((j) => ambiguous[j]) ||
      new Set(cands.map((i) => keyed[i].c.termId)).size > 1
    const termId = multiTerm ? null : first.c.termId
    const recomputed = round2(cands.reduce((s, i) => s + keyed[i].c.rebateEarned, 0))
    const collected = round2(ents.reduce((s, j) => s + entries[j].amount, 0))
    const delta = round2(recomputed - collected)
    if (Math.abs(delta) < 0.005) return

    if (multiTerm) {
      const { start, end } = span()
      const periodStart = dateFromKey(start)
      const periodEnd = endOfDayUTC(dateFromKey(end))
      const exactSpan = ents.some((j) => entries[j].start === start && entries[j].end === end)
      if (delta > 0 && !exactSpan) {
        const prefix = engineAccrualPrefixOf(first.c.row.notes) ?? AUTO_ACCRUAL_PREFIX
        const termCount = new Set(cands.map((i) => keyed[i].c.termId)).size
        rows.push({
          ...first.c.row,
          termId: null,
          rebateEarned: delta,
          rebateCollected: 0,
          payPeriodStart: periodStart,
          payPeriodEnd: periodEnd,
          collectionDate: null,
          notes: `${prefix} contract-level · recomputed ${money(recomputed)} across ${termCount} terms · less ${money(collected)} collected`,
        })
        sumEarned += delta
        return
      }
      rows.push(
        trueUpRow({
          contractId: first.c.row.contractId,
          facilityId: first.c.row.facilityId,
          termId: null,
          periodStart,
          periodEnd,
          recomputed,
          collected,
        }),
      )
      sumEarned += delta
      trueUps += 1
      return
    }

    const exactCollected = ents.some(
      (j) => entries[j].start === first.start && entries[j].end === first.end,
    )
    if (cands.length === 1 && delta > 0 && !exactCollected) {
      rows.push({
        ...first.c.row,
        termId,
        rebateEarned: delta,
        rebateCollected: 0,
        notes: `${first.c.row.notes ?? ""} · less ${money(collected)} collected`,
      })
      sumEarned += delta
      return
    }

    const { start, end } = span()
    const spansCandidate = cands.length === 1 && first.start === start && first.end === end
    rows.push(
      trueUpRow({
        contractId: first.c.row.contractId,
        facilityId: first.c.row.facilityId,
        termId,
        periodStart: spansCandidate ? first.c.periodStart : dateFromKey(start),
        periodEnd: spansCandidate ? first.c.periodEnd : endOfDayUTC(dateFromKey(end)),
        recomputed,
        collected,
      }),
    )
    sumEarned += delta
    trueUps += 1
  }

  for (const group of groups.values()) {
    if (group.ents.length === 0) {
      emitAsComputed(group.cands)
      continue
    }
    const openCands = group.cands.filter(isOpenCand)
    const closedCands = group.cands.filter((i) => !isOpenCand(i))
    const openSpan = sideSpan(openCands.map((i) => keyed[i]))
    const overlapTotal = (j: number, cands: readonly number[]) => {
      const e = entries[j]
      return distinctDays(
        cands.flatMap((i) => {
          if (e.termId !== null && e.termId !== keyed[i].c.termId) return []
          const start = e.start > keyed[i].start ? e.start : keyed[i].start
          const end = e.end < keyed[i].end ? e.end : keyed[i].end
          return start <= end ? [{ start, end }] : []
        }),
      )
    }
    const netsOpen = (j: number) => {
      const e = entries[j]
      if (openSpan && e.start === openSpan.start && e.end === openSpan.end) return true
      const open = overlapTotal(j, openCands)
      const closed = overlapTotal(j, closedCands)
      if (open !== closed) return open > closed
      return endOfDayUTC(dateFromKey(e.end)).getTime() > asOfMs
    }
    const openEnts = group.ents.filter(netsOpen)
    const closedEnts = group.ents.filter((j) => !netsOpen(j))
    if (openEnts.length > 0) net(openCands, openEnts, true)
    else emitAsComputed(openCands)
    if (closedEnts.length > 0) net(closedCands, closedEnts, false)
    else emitAsComputed(closedCands)
  }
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
      { notes: escapedStartsWith(input.termPrefix) },
      { termId: input.termId, notes: escapedStartsWith(AUTO_TRUE_UP_PREFIX) },
    ],
  }
}
