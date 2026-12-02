import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import {
  collectedLedgerFromRows,
  reconcileWithCollected,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import type { Prisma } from "@/lib/generated/prisma/client"

const AS_OF = new Date("2026-12-01T12:00:00Z")

interface CollectedRow {
  termId: string | null
  payPeriodStart: Date
  payPeriodEnd: Date
  rebateEarned: string
}

const day = (d: unknown) => new Date(d as Date).toISOString().slice(0, 10)
const cents = (n: number) => Math.round(n * 100)

function win(termId: string, start: string, end: string, earned: number): AccrualCandidate {
  const periodStart = new Date(`${start}T00:00:00Z`)
  const periodEnd = new Date(`${end}T23:59:59.999Z`)
  return {
    termId,
    periodStart,
    periodEnd,
    rebateEarned: earned,
    emit: earned > 0,
    row: {
      contractId: "c-1",
      facilityId: "f-1",
      rebateEarned: earned,
      payPeriodStart: periodStart,
      payPeriodEnd: periodEnd,
      notes: `[auto-accrual] term:${termId}`,
    },
  }
}

function collected(termId: string | null, start: string, end: string, amount: number): CollectedRow {
  return {
    termId,
    payPeriodStart: new Date(`${start}T00:00:00Z`),
    payPeriodEnd: new Date(`${end}T23:59:59.999Z`),
    rebateEarned: amount.toFixed(2),
  }
}

function asCollected(rows: readonly Prisma.RebateCreateManyInput[]): CollectedRow[] {
  return rows.map((r) => ({
    termId: r.termId ?? null,
    payPeriodStart: new Date(r.payPeriodStart as Date),
    payPeriodEnd: new Date(r.payPeriodEnd as Date),
    rebateEarned: Number(r.rebateEarned).toFixed(2),
  }))
}

const sumRows = (rows: readonly { rebateEarned: unknown }[]) =>
  rows.reduce((s, r) => s + cents(Number(r.rebateEarned)), 0)

describe("a null-term collection on a multi-term contract does not flip sides on rerun", () => {
  const t0 = [
    win("t0", "2026-01-01", "2026-03-31", 50),
    win("t0", "2026-04-01", "2026-06-30", 60),
    win("t0", "2026-07-01", "2026-09-30", 70),
    win("t0", "2026-10-01", "2026-12-31", 200),
  ]
  const t1 = [
    win("t1", "2026-01-01", "2026-03-31", 80),
    win("t1", "2026-04-01", "2026-06-30", 90),
    win("t1", "2026-07-01", "2026-09-30", 100),
  ]
  const t2 = [win("t2", "2026-01-01", "2026-12-31", 100)]
  const candidates = [...t0, ...t1, ...t2]
  const legacyQ4 = collected(null, "2026-10-01", "2026-12-31", 112.5)

  it("writes a $187.50 contract-level remainder over the open side's span", () => {
    const out = reconcileWithCollected(candidates, collectedLedgerFromRows([legacyQ4]), AS_OF)
    const contractLevel = out.rows.filter((r) => r.termId === null)
    expect(contractLevel).toHaveLength(1)
    expect(Number(contractLevel[0]!.rebateEarned)).toBe(187.5)
    expect(day(contractLevel[0]!.payPeriodStart)).toBe("2026-01-01")
    expect(day(contractLevel[0]!.payPeriodEnd)).toBe("2026-12-31")
    expect(out.rows.filter((r) => r.termId !== null)).toHaveLength(6)
  })

  it("once the remainder is collected, a rerun writes the closed quarters unchanged and nothing else", () => {
    const first = reconcileWithCollected(candidates, collectedLedgerFromRows([legacyQ4]), AS_OF)
    const remainder = first.rows.filter((r) => r.termId === null)
    const second = reconcileWithCollected(
      candidates,
      collectedLedgerFromRows([legacyQ4, ...asCollected(remainder)]),
      AS_OF,
    )
    expect(second.rows).toEqual(first.rows.filter((r) => r.termId !== null))
  })

  it("with the closed quarters already collected, the rerun writes nothing", () => {
    const closedCollected = [...t0.slice(0, 3), ...t1].map((c) =>
      collected(c.termId, day(c.periodStart), day(c.periodEnd), c.rebateEarned),
    )
    const first = reconcileWithCollected(
      candidates,
      collectedLedgerFromRows([legacyQ4, ...closedCollected]),
      AS_OF,
    )
    expect(first.rows).toHaveLength(1)
    expect(Number(first.rows[0]!.rebateEarned)).toBe(187.5)
    const second = reconcileWithCollected(
      candidates,
      collectedLedgerFromRows([legacyQ4, ...closedCollected, ...asCollected(first.rows)]),
      AS_OF,
    )
    expect(second.rows).toEqual([])
  })
})

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
const monthStart = (index: number) => iso(2025, index, 1)
const monthEnd = (index: number) => iso(2025, index + 1, 0)

function randomCase(rand: () => number, multiTerm: boolean) {
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
  const termCount = multiTerm ? int(2, 3) : 1
  const widths = [1, 3, 6, 12]
  const candidates: AccrualCandidate[] = []
  for (let t = 0; t < termCount; t++) {
    const width = widths[int(0, widths.length - 1)]!
    const first = int(0, 12)
    const last = int(first, 23)
    for (let m = first; m <= last; m += width) {
      candidates.push(win(`t${t}`, monthStart(m), monthEnd(Math.min(m + width - 1, 23)), int(0, 100_000) / 100))
    }
  }
  const ledger: CollectedRow[] = []
  for (const c of candidates) {
    if (c.periodEnd.getTime() > AS_OF.getTime() && rand() < 0.7) continue
    if (rand() < 0.5) {
      const amount = rand() < 0.6 ? c.rebateEarned : int(0, 100_000) / 100
      ledger.push(collected(c.termId, day(c.periodStart), day(c.periodEnd), amount))
    }
  }
  const legacyCount = int(0, 2)
  for (let i = 0; i < legacyCount; i++) {
    const a = int(0, 23)
    const b = int(a, Math.min(23, a + int(0, 11)))
    ledger.push(collected(null, monthStart(a), monthEnd(b), int(1, 100_000) / 100))
  }
  return { candidates, ledger }
}

function linkedTotal(candidates: readonly AccrualCandidate[], ledger: readonly CollectedRow[]): number {
  return ledger.reduce((s, e) => {
    const start = day(e.payPeriodStart)
    const end = day(e.payPeriodEnd)
    const linked = candidates.some(
      (c) =>
        (e.termId === null || e.termId === c.termId) &&
        start <= day(c.periodEnd) &&
        day(c.periodStart) <= end,
    )
    return linked ? s + cents(Number(e.rebateEarned)) : s
  }, 0)
}

describe("reconcileWithCollected conserves money and settles on rerun (seeded property loop)", () => {
  for (const multiTerm of [false, true]) {
    it(`${multiTerm ? "multi-term" : "single-term"} contracts`, () => {
      const rand = mulberry32(multiTerm ? 20261203 : 20261202)
      for (let iteration = 0; iteration < 400; iteration++) {
        const { candidates, ledger } = randomCase(rand, multiTerm)
        const recomputed = candidates.reduce((s, c) => s + cents(c.rebateEarned), 0)
        const context = { iteration, candidates: candidates.length, ledger: ledger.length }

        const first = reconcileWithCollected(candidates, collectedLedgerFromRows(ledger), AS_OF)
        expect({ context, total: sumRows(first.rows) + linkedTotal(candidates, ledger) }).toEqual({
          context,
          total: recomputed,
        })
        expect(reconcileWithCollected(candidates, collectedLedgerFromRows(ledger), AS_OF)).toEqual(
          first,
        )

        const partial = first.rows.filter(() => rand() < 0.5)
        const ledger2 = [...ledger, ...asCollected(partial)]
        const second = reconcileWithCollected(candidates, collectedLedgerFromRows(ledger2), AS_OF)
        expect({ context, total: sumRows(second.rows) + linkedTotal(candidates, ledger2) }).toEqual({
          context,
          total: recomputed,
        })

        const settledLedger = [...ledger2, ...asCollected(second.rows)]
        const settled = reconcileWithCollected(
          candidates,
          collectedLedgerFromRows(settledLedger),
          AS_OF,
        )
        expect({ context, rows: settled.rows }).toEqual({ context, rows: [] })
      }
    })
  }
})
