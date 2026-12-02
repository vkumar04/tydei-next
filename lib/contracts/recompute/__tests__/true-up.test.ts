import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  invoices: [] as { id: string; invoiceDate: Date }[],
  collected: [] as {
    termId: string | null
    notes: string
    payPeriodStart: Date
    payPeriodEnd: Date
    rebateEarned: number
  }[],
  rebateFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    invoice: { findMany: vi.fn(async () => h.invoices) },
    rebate: { findMany: h.rebateFindMany },
  },
}))

import { computeInvoiceAccrualForTerm } from "@/lib/contracts/recompute/invoice"
import {
  collectedLedgerFromRows,
  reconcileWithCollected,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"
import { AUTO_TRUE_UP_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"

const TERM = {
  id: "term-inv",
  rebateMethod: "cumulative",
  evaluationPeriod: "annual",
  effectiveStart: new Date(Date.UTC(2025, 0, 1)),
  effectiveEnd: new Date(Date.UTC(2025, 11, 31)),
  tiers: [
    { tierNumber: 1, tierName: "T1", spendMin: 0, spendMax: 1, rebateValue: 30 },
    { tierNumber: 2, tierName: "T2", spendMin: 2, spendMax: null, rebateValue: 50 },
  ],
}

const INPUT = {
  contractId: "c-inv",
  vendorId: "v-1",
  facilityId: "f-1",
  contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
  contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
  term: TERM,
}

const invoicesIn2025 = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `inv-${i}`,
    invoiceDate: new Date(Date.UTC(2025, 3, 1 + i)),
  }))

const collectedTwoInvoices = {
  termId: "term-inv",
  notes: "[auto-invoice-accrual] term:term-inv · 2 invoices · $100.00",
  payPeriodStart: new Date("2025-01-01"),
  payPeriodEnd: new Date("2025-12-31"),
  rebateEarned: 100,
}

beforeEach(() => {
  h.invoices = []
  h.collected = []
  h.rebateFindMany.mockReset().mockImplementation(async () => h.collected)
})

describe("E5 — late data after a collected period writes a separate true-up row", () => {
  it("positive delta: a late third invoice lifts 2 × $50 = $100 to 3 × $50 = $150 → +$50.00 true-up", async () => {
    h.collected = [collectedTwoInvoices]
    h.invoices = invoicesIn2025(3)
    const w = await computeInvoiceAccrualForTerm(INPUT)
    expect(w.rows).toHaveLength(1)
    const row = w.rows[0]
    expect(row.notes?.startsWith(`${AUTO_TRUE_UP_PREFIX} term:term-inv`)).toBe(true)
    expect(row.termId).toBe("term-inv")
    expect(Number(row.rebateEarned)).toBe(50)
    expect(row.collectionDate).toBeNull()
    expect(Number(row.rebateCollected)).toBe(0)
    expect((row.payPeriodStart as Date).toISOString().slice(0, 10)).toBe("2025-01-01")
    expect(w.sumEarned).toBe(50)
  })

  it("negative delta: one invoice cancelled drops it to 1 × $30 = $30 → −$70.00 true-up", async () => {
    h.collected = [collectedTwoInvoices]
    h.invoices = invoicesIn2025(1)
    const w = await computeInvoiceAccrualForTerm(INPUT)
    expect(w.rows).toHaveLength(1)
    expect(Number(w.rows[0].rebateEarned)).toBe(-70)
    expect(w.rows[0].notes).toContain("recomputed $30.00 vs collected $100.00 → −$70.00")
    expect(w.sumEarned).toBe(-70)
  })

  it("no delta: the collected row stands alone and no true-up is written", async () => {
    h.collected = [collectedTwoInvoices]
    h.invoices = invoicesIn2025(2)
    const w = await computeInvoiceAccrualForTerm(INPUT)
    expect(w.rows).toEqual([])
    expect(w.sumEarned).toBe(0)
  })

  it("idempotent: a re-run against the same collected ledger writes the same single true-up, and the wipe owns it", async () => {
    h.collected = [collectedTwoInvoices]
    h.invoices = invoicesIn2025(3)
    const first = await computeInvoiceAccrualForTerm(INPUT)
    const second = await computeInvoiceAccrualForTerm(INPUT)
    expect(second.rows).toEqual(first.rows)
    expect(second.rows).toHaveLength(1)
    expect(first.wipe).toEqual({
      contractId: "c-inv",
      collectionDate: null,
      OR: [
        { notes: { startsWith: "[auto-invoice-accrual] term:term-inv" } },
        { termId: "term-inv", notes: { startsWith: AUTO_TRUE_UP_PREFIX } },
      ],
    })
  })

  it("the collected-ledger read only sees collected rows", async () => {
    h.invoices = invoicesIn2025(3)
    await computeInvoiceAccrualForTerm(INPUT)
    const where = h.rebateFindMany.mock.calls[0][0].where
    expect(where.collectionDate).toEqual({ not: null })
    expect(where.contractId).toBe("c-inv")
  })

  it("a collected true-up counts toward the period total, so the next run nets to zero", async () => {
    h.collected = [
      collectedTwoInvoices,
      {
        termId: "term-inv",
        notes: `${AUTO_TRUE_UP_PREFIX} term:term-inv · recomputed $150.00 vs collected $100.00 → +$50.00`,
        payPeriodStart: new Date("2025-01-01"),
        payPeriodEnd: new Date("2025-12-31"),
        rebateEarned: 50,
      },
    ]
    h.invoices = invoicesIn2025(3)
    const w = await computeInvoiceAccrualForTerm(INPUT)
    expect(w.rows).toEqual([])
  })

  it("a legacy collected row without termId is attributed by its term prefix", async () => {
    h.collected = [{ ...collectedTwoInvoices, termId: null }]
    h.invoices = invoicesIn2025(3)
    const w = await computeInvoiceAccrualForTerm(INPUT)
    expect(w.rows).toHaveLength(1)
    expect(Number(w.rows[0].rebateEarned)).toBe(50)
  })

  it("tie-in contracts never preserve, so they never write a true-up", async () => {
    h.collected = [collectedTwoInvoices]
    h.invoices = invoicesIn2025(3)
    const w = await computeInvoiceAccrualForTerm({ ...INPUT, isTieIn: true })
    expect(w.rows).toHaveLength(1)
    expect(w.rows[0].notes?.startsWith("[auto-invoice-accrual]")).toBe(true)
    expect(Number(w.rows[0].rebateEarned)).toBe(150)
    expect(h.rebateFindMany).not.toHaveBeenCalled()
  })
})

describe("reconcileWithCollected", () => {
  const P = { start: new Date("2024-06-01T00:00:00Z"), end: new Date("2025-05-31T23:59:59.999Z") }
  const cand = (termId: string | null, earned: number): AccrualCandidate => ({
    termId,
    periodStart: P.start,
    periodEnd: P.end,
    rebateEarned: earned,
    emit: earned > 0,
    row: {
      contractId: "c-1",
      facilityId: "f-1",
      rebateEarned: earned,
      payPeriodStart: P.start,
      payPeriodEnd: P.end,
      notes: "[auto-accrual] x",
    },
  })

  it("rounds to cents before comparing, so sub-cent drift writes nothing", () => {
    const ledger = collectedLedgerFromRows([
      { termId: "t", payPeriodStart: P.start, payPeriodEnd: P.end, rebateEarned: "427441.81" },
    ])
    expect(reconcileWithCollected([cand("t", 427_441.808)], ledger).rows).toEqual([])
  })

  it("a period recomputed to $0 still trues up the full collected amount", () => {
    const ledger = collectedLedgerFromRows([
      { termId: "t", payPeriodStart: P.start, payPeriodEnd: P.end, rebateEarned: "1200.00" },
    ])
    const out = reconcileWithCollected([cand("t", 0)], ledger)
    expect(out.rows).toHaveLength(1)
    expect(Number(out.rows[0].rebateEarned)).toBe(-1200)
  })

  it("stamps termId on fresh rows", () => {
    const out = reconcileWithCollected([cand("t-9", 10)], collectedLedgerFromRows([]))
    expect(out.rows[0].termId).toBe("t-9")
  })
})

describe("reconcileWithCollected with a wide legacy collected row", () => {
  const AS_OF = new Date("2026-12-01T12:00:00Z")
  const win = (termId: string, start: string, end: string, earned: number): AccrualCandidate => ({
    termId,
    periodStart: new Date(`${start}T00:00:00Z`),
    periodEnd: new Date(`${end}T23:59:59.999Z`),
    rebateEarned: earned,
    emit: earned > 0,
    row: {
      contractId: "c-1",
      facilityId: "f-1",
      rebateEarned: earned,
      payPeriodStart: new Date(`${start}T00:00:00Z`),
      payPeriodEnd: new Date(`${end}T23:59:59.999Z`),
      notes: `[auto-accrual] ${termId}`,
    },
  })
  const wide = collectedLedgerFromRows([
    {
      termId: null,
      payPeriodStart: new Date("2024-01-01T00:00:00Z"),
      payPeriodEnd: new Date("2027-12-31T00:00:00Z"),
      rebateEarned: "1000.00",
    },
  ])

  it("clamps the contract-level row to the closed periods", () => {
    const out = reconcileWithCollected(
      [
        win("t-a", "2024-01-01", "2024-12-31", 800),
        win("t-b", "2025-01-01", "2025-12-31", 700),
      ],
      wide,
      AS_OF,
    )
    expect(out.rows).toHaveLength(1)
    const row = out.rows[0]!
    expect(row.termId).toBeNull()
    expect(Number(row.rebateEarned)).toBe(500)
    expect(new Date(row.payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-12-31")
    expect(new Date(row.payPeriodEnd as Date).getTime()).toBeLessThanOrEqual(AS_OF.getTime())
  })

  it("clamps a negative contract-level true-up too", () => {
    const out = reconcileWithCollected(
      [win("t-a", "2024-01-01", "2024-12-31", 300), win("t-b", "2025-01-01", "2025-12-31", 200)],
      wide,
      AS_OF,
    )
    expect(out.rows).toHaveLength(1)
    expect(Number(out.rows[0]!.rebateEarned)).toBe(-500)
    expect(new Date(out.rows[0]!.payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-12-31")
  })

  it("emits an open-period candidate on its own and never writes a future period end from the union", () => {
    const out = reconcileWithCollected(
      [
        win("t-a", "2024-01-01", "2024-12-31", 800),
        win("t-b", "2025-01-01", "2025-12-31", 700),
        win("t-a", "2026-01-01", "2026-12-31", 400),
      ],
      wide,
      AS_OF,
    )
    const open = out.rows.filter(
      (r) => new Date(r.payPeriodStart as Date).toISOString().slice(0, 10) === "2026-01-01",
    )
    expect(open).toHaveLength(1)
    expect(Number(open[0]!.rebateEarned)).toBe(400)
    expect(open[0]!.termId).toBe("t-a")
    const netted = out.rows.filter((r) => r.termId === null)
    expect(netted).toHaveLength(1)
    expect(Number(netted[0]!.rebateEarned)).toBe(500)
    expect(new Date(netted[0]!.payPeriodEnd as Date).getTime()).toBeLessThanOrEqual(AS_OF.getTime())
  })
})

describe("reconcileWithCollected with a collection logged against the open period", () => {
  const AS_OF = new Date("2026-12-01T12:00:00Z")
  const win = (start: string, end: string, earned: number): AccrualCandidate => ({
    termId: "t-q",
    periodStart: new Date(`${start}T00:00:00Z`),
    periodEnd: new Date(`${end}T23:59:59.999Z`),
    rebateEarned: earned,
    emit: earned > 0,
    row: {
      contractId: "c-1",
      facilityId: "f-1",
      rebateEarned: earned,
      payPeriodStart: new Date(`${start}T00:00:00Z`),
      payPeriodEnd: new Date(`${end}T23:59:59.999Z`),
      notes: "[auto-accrual] term:t-q",
    },
  })
  const collectedRow = (start: string, end: string, amount: number, termId: string | null = "t-q") => ({
    termId,
    payPeriodStart: new Date(`${start}T00:00:00Z`),
    payPeriodEnd: new Date(`${end}T23:59:59.999Z`),
    rebateEarned: amount.toFixed(2),
  })
  const q4 = () => win("2026-10-01", "2026-12-31", 450)
  const day = (d: unknown) => new Date(d as Date).toISOString().slice(0, 10)

  it("nets $300 collected on the open Q4 against the $450 recomputed and writes only the $150 difference", () => {
    const ledger = collectedLedgerFromRows([collectedRow("2026-10-01", "2026-12-31", 300)])
    const out = reconcileWithCollected([q4()], ledger, AS_OF)
    expect(out.rows).toHaveLength(1)
    const row = out.rows[0]!
    expect(Number(row.rebateEarned)).toBe(150)
    expect(row.termId).toBe("t-q")
    expect(row.notes).toContain("recomputed $450.00 vs collected $300.00")
    expect(day(row.payPeriodStart)).toBe("2026-10-01")
    expect(day(row.payPeriodEnd)).toBe("2026-12-31")
    expect(out.sumEarned).toBe(150)
  })

  it("rerunning writes the same rows, and once the difference is collected it writes nothing", () => {
    const ledger = collectedLedgerFromRows([collectedRow("2026-10-01", "2026-12-31", 300)])
    const first = reconcileWithCollected([q4()], ledger, AS_OF)
    const second = reconcileWithCollected([q4()], ledger, AS_OF)
    expect(second).toEqual(first)
    const settled = collectedLedgerFromRows([
      collectedRow("2026-10-01", "2026-12-31", 300),
      {
        termId: first.rows[0]!.termId ?? null,
        payPeriodStart: first.rows[0]!.payPeriodStart as Date,
        payPeriodEnd: first.rows[0]!.payPeriodEnd as Date,
        rebateEarned: String(first.rows[0]!.rebateEarned),
      },
    ])
    expect(reconcileWithCollected([q4()], settled, AS_OF).rows).toEqual([])
  })

  it("splits a group: closed entries net against closed periods, an open entry against the open period", () => {
    const ledger = collectedLedgerFromRows([
      collectedRow("2026-07-01", "2026-09-30", 200),
      collectedRow("2026-09-20", "2026-12-31", 300),
    ])
    const out = reconcileWithCollected(
      [win("2026-07-01", "2026-09-30", 200), q4()],
      ledger,
      AS_OF,
    )
    expect(out.rows).toHaveLength(1)
    const row = out.rows[0]!
    expect(Number(row.rebateEarned)).toBe(150)
    expect(row.notes).toContain("less $300.00 collected")
    expect(day(row.payPeriodStart)).toBe("2026-10-01")
    expect(day(row.payPeriodEnd)).toBe("2026-12-31")
  })

  it("an over-collected open period writes a negative true-up instead of dropping the collection", () => {
    const ledger = collectedLedgerFromRows([collectedRow("2026-11-01", "2026-12-31", 500, null)])
    const out = reconcileWithCollected([q4()], ledger, AS_OF)
    expect(out.rows).toHaveLength(1)
    expect(Number(out.rows[0]!.rebateEarned)).toBe(-50)
    expect(out.rows[0]!.notes?.startsWith(AUTO_TRUE_UP_PREFIX)).toBe(true)
    expect(day(out.rows[0]!.payPeriodStart)).toBe("2026-10-01")
    expect(day(out.rows[0]!.payPeriodEnd)).toBe("2026-12-31")
  })
})
