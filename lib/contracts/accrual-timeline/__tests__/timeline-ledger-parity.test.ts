import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

type CogRow = {
  transactionDate: Date
  extendedPrice: number
  category: string | null
  vendorItemNo: string
  quantity: number
  unitCost: number
}
type LedgerRow = {
  rebateEarned: number
  payPeriodStart: Date
  payPeriodEnd: Date
  notes: string
}

const state = vi.hoisted(() => ({
  cog: [] as CogRow[],
  ledger: [] as LedgerRow[],
  carvedSkus: [] as string[],
}))

type NotesClause = { notes?: { startsWith?: string } }

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: vi.fn(async () => state.cog),
      groupBy: vi.fn(async () => []),
    },
    contractPricing: {
      findMany: vi.fn(async () =>
        state.carvedSkus.map((vendorItemNo) => ({ vendorItemNo })),
      ),
    },
    case: { findMany: vi.fn(async () => []) },
    rebate: {
      findMany: vi.fn(async (args: { where?: { OR?: NotesClause[] } }) => {
        const or = args.where?.OR
        if (!or) return state.ledger
        const prefixes = or
          .map((c) => c.notes?.startsWith)
          .filter((p): p is string => typeof p === "string")
        return state.ledger.filter((r) =>
          prefixes.some((p) => r.notes.startsWith(p)),
        )
      }),
    },
  },
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

const D = (iso: string) => new Date(`${iso}T00:00:00Z`)

const spendTier = {
  id: "tier-s1",
  termId: "term-spend",
  tierNumber: 1,
  tierName: null,
  spendMin: 0,
  spendMax: 1_499_999,
  volumeMin: null,
  volumeMax: null,
  marketShareMin: null,
  marketShareMax: null,
  rebateValue: 0.1,
  rebateType: "percent_of_spend",
}

function term(overrides: Record<string, unknown>) {
  return {
    rebateMethod: "cumulative",
    evaluationPeriod: "annual",
    appliesTo: "all_products",
    categories: [],
    effectiveStart: D("2025-01-01"),
    effectiveEnd: D("2025-12-31"),
    createdAt: D("2025-01-01"),
    tiers: [],
    ...overrides,
  }
}

function contractWith(terms: Array<Record<string, unknown>>, expiration: string) {
  return {
    id: "c-sn",
    name: "Carve-out parity",
    vendorId: "v-1",
    facilityId: "fac-1",
    contractType: "usage",
    effectiveDate: D("2025-01-01"),
    expirationDate: D(expiration),
    productCategory: null,
    terms,
  } as unknown as AccrualContract
}

const spendTerm = term({
  id: "term-spend",
  termType: "spend_rebate",
  termName: "Merit Rebate",
  tiers: [spendTier],
})
const carveTerm = term({
  id: "term-carve",
  termType: "carve_out",
  termName: "Carve-Out (from pricing file)",
  appliesTo: "specific_items",
  tiers: [],
})

function cogRow(date: string, sku: string, amount: number): CogRow {
  return {
    transactionDate: D(date),
    extendedPrice: amount,
    category: "Sports Medicine",
    vendorItemNo: sku,
    quantity: 1,
    unitCost: amount,
  }
}

type TimelineRow = {
  month: string
  accruedAmount: number
  projectedAmount?: number
  isPeriodSubtotal?: boolean
  tierAchieved: number
  termContributions: Array<{ termIndex: number; accruedAmount: number }>
}

function monthRowsOf(rows: readonly unknown[]): TimelineRow[] {
  return (rows as TimelineRow[]).filter((r) => !r.isPeriodSubtotal)
}

function closedRowEarned(rows: readonly unknown[]): number {
  return monthRowsOf(rows).reduce(
    (s, r) => s + Number(r.accruedAmount) - Number(r.projectedAmount ?? 0),
    0,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(D("2026-06-15"))
  state.cog = []
  state.ledger = []
  state.carvedSkus = []
})

afterEach(() => {
  vi.useRealTimers()
})

describe("accrual timeline — every SKU carved, spend term qualifies but pays $0", () => {
  it("closed-period earned equals the persisted carve-out ledger, not double", async () => {
    state.carvedSkus = ["71337059", "71337062"]
    state.cog = [
      cogRow("2025-02-10", "71337059", 200_000),
      cogRow("2025-05-10", "71337062", 150_000),
      cogRow("2025-09-10", "71337059", 100_000),
    ]
    state.ledger = [
      {
        rebateEarned: 45_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-carve-out-accrual] term:term-carve · 2 carve lines · $45000.00",
      },
    ]
    const ledgerTotal = sumEarnedRebatesLifetime(state.ledger)

    const result = await buildAccrualTimelineForContract(
      contractWith([spendTerm, carveTerm], "2025-12-31"),
      "fac-1",
      { spendBasis: "accrual" },
    )

    expect(result.totals.earned).toBeCloseTo(ledgerTotal, 2)
    expect(result.totals.projected).toBe(0)
    expect(closedRowEarned(result.rows)).toBeCloseTo(ledgerTotal, 2)

    const months = monthRowsOf(result.rows)
    expect(months.some((r) => r.tierAchieved === 1)).toBe(true)
    const spendContribution = months
      .flatMap((r) => r.termContributions)
      .filter((c) => c.termIndex === 0)
      .reduce((s, c) => s + c.accruedAmount, 0)
    expect(spendContribution).toBe(0)
    expect(result.rows.some((r) => (r as TimelineRow).isPeriodSubtotal)).toBe(true)
    expect(result.totals.earned + result.totals.projected).toBeCloseTo(
      monthRowsOf(result.rows).reduce((s, r) => s + Number(r.accruedAmount), 0),
      2,
    )
  })
})

describe("accrual timeline ↔ persisted ledger parity", () => {
  it("mixed contract: partial carve-out plus a paying spend term", async () => {
    state.carvedSkus = ["CARVED-1"]
    state.cog = [
      cogRow("2025-03-10", "CARVED-1", 100_000),
      cogRow("2025-04-10", "PLAIN-1", 300_000),
      cogRow("2025-10-10", "PLAIN-2", 100_000),
    ]
    state.ledger = [
      {
        rebateEarned: 40_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-accrual] term:term-spend tier 1",
      },
      {
        rebateEarned: 10_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-carve-out-accrual] term:term-carve · 1 carve lines · $10000.00",
      },
    ]
    const ledgerTotal = sumEarnedRebatesLifetime(state.ledger)

    const result = await buildAccrualTimelineForContract(
      contractWith([spendTerm, carveTerm], "2025-12-31"),
      "fac-1",
      { spendBasis: "accrual" },
    )

    expect(result.totals.earned).toBeCloseTo(ledgerTotal, 2)
    expect(closedRowEarned(result.rows)).toBeCloseTo(ledgerTotal, 2)
    expect(result.totals.projected).toBe(0)
  })

  it("carve-out-only contract: overlay-only path matches the ledger", async () => {
    state.carvedSkus = ["CARVED-1"]
    state.cog = [cogRow("2025-03-10", "CARVED-1", 100_000)]
    state.ledger = [
      {
        rebateEarned: 10_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-carve-out-accrual] term:term-carve · 1 carve lines · $10000.00",
      },
    ]

    const result = await buildAccrualTimelineForContract(
      contractWith([carveTerm], "2025-12-31"),
      "fac-1",
      { spendBasis: "accrual" },
    )

    expect(result.totals.earned).toBeCloseTo(10_000, 2)
    expect(closedRowEarned(result.rows)).toBeCloseTo(10_000, 2)
    expect(result.totals.projected).toBe(0)
  })

  it("spend-only contract with an open year: closed earned equals the ledger and the open year is a labeled projection", async () => {
    const openSpendTerm = term({
      id: "term-spend",
      termType: "spend_rebate",
      termName: "Merit Rebate",
      tiers: [spendTier],
      effectiveEnd: D("2026-12-31"),
    })
    state.cog = [
      cogRow("2025-04-10", "PLAIN-1", 300_000),
      cogRow("2026-02-10", "PLAIN-1", 50_000),
    ]
    state.ledger = [
      {
        rebateEarned: 30_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-accrual] term:term-spend tier 1",
      },
    ]

    const result = await buildAccrualTimelineForContract(
      contractWith([openSpendTerm], "2026-12-31"),
      "fac-1",
      { spendBasis: "accrual" },
    )

    expect(result.totals.earned).toBeCloseTo(30_000, 2)
    expect(closedRowEarned(result.rows)).toBeCloseTo(30_000, 2)
    expect(result.totals.projected).toBeCloseTo(5_000, 2)
    const projectedRows = monthRowsOf(result.rows).filter(
      (r) => Number(r.projectedAmount ?? 0) > 0,
    )
    expect(projectedRows.length).toBeGreaterThan(0)
    expect(projectedRows.every((r) => r.month >= "2026-01")).toBe(true)
  })

  it("future-dated ledger rows count as projection, not earned", async () => {
    state.carvedSkus = ["CARVED-1"]
    state.cog = [cogRow("2026-03-10", "CARVED-1", 100_000)]
    const carveOpen = term({
      id: "term-carve",
      termType: "carve_out",
      termName: "Carve-Out",
      appliesTo: "specific_items",
      effectiveStart: D("2025-01-01"),
      effectiveEnd: D("2026-12-31"),
    })
    state.ledger = [
      {
        rebateEarned: 4_000,
        payPeriodStart: D("2025-01-01"),
        payPeriodEnd: D("2025-12-31"),
        notes: "[auto-carve-out-accrual] term:term-carve · 1 carve lines · $4000.00",
      },
      {
        rebateEarned: 10_000,
        payPeriodStart: D("2026-01-01"),
        payPeriodEnd: D("2026-12-31"),
        notes: "[auto-carve-out-accrual] term:term-carve · 1 carve lines · $10000.00",
      },
    ]

    const result = await buildAccrualTimelineForContract(
      contractWith([carveOpen], "2026-12-31"),
      "fac-1",
      { spendBasis: "accrual" },
    )

    expect(result.totals.earned).toBeCloseTo(4_000, 2)
    expect(result.totals.projected).toBeCloseTo(10_000, 2)
    expect(closedRowEarned(result.rows)).toBeCloseTo(4_000, 2)
  })
})
