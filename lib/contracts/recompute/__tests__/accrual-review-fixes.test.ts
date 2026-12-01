import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const state = {
    contracts: new Map<string, Row>(),
    cog: [] as Row[],
    pricing: [] as Row[],
    created: [] as Row[],
  }
  const matches = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true
    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue
      if (key === "OR") {
        if (!(cond as Row[]).some((c) => matches(row, c))) return false
        continue
      }
      const value = row[key]
      if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as { in?: unknown[]; gte?: Date; lte?: Date }
        if (c.in && !c.in.includes(value)) return false
        if (c.gte && (value as Date).getTime() < c.gte.getTime()) return false
        if (c.lte && (value as Date).getTime() > c.lte.getTime()) return false
        continue
      }
      if (value !== cond) return false
    }
    return true
  }
  const rebate = {
    findMany: async () => [],
    deleteMany: async () => ({ count: 0 }),
    createMany: async ({ data }: { data: Row[] }) => {
      state.created.push(...data)
      return { count: data.length }
    },
    aggregate: async () => ({
      _sum: {
        rebateEarned: state.created
          .filter((r) => String(r.notes).startsWith("[auto-accrual]"))
          .reduce((s, r) => s + Number(r.rebateEarned), 0),
      },
    }),
  }
  const tx = { $executeRaw: async () => 0, rebate }
  const prisma = {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    contract: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.contracts.get(where.id) ?? null,
      findMany: async () => [],
    },
    contractPricing: {
      count: async () => state.pricing.length,
      findMany: async () => state.pricing,
    },
    cOGRecord: {
      findMany: async ({ where }: { where: Row }) =>
        state.cog.filter((r) => matches(r, where)),
      groupBy: async () => [],
    },
    rebate,
  }
  return { state, prisma }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import {
  reconcileWithCollected,
  collectedLedgerFromRows,
  type AccrualCandidate,
} from "@/lib/contracts/recompute/preserved-collected"

interface TierSpec {
  spendMin: number
  rebateValue: number
}

function spendTerm(id: string, over: Row = {}, tiers: TierSpec[] = [{ spendMin: 0, rebateValue: 0.04 }]): Row {
  return {
    id,
    termName: id,
    termType: "spend_rebate",
    appliesTo: "all_products",
    categories: [],
    cptCodes: [],
    rebateMethod: "cumulative",
    evaluationPeriod: "annual",
    effectiveStart: null,
    effectiveEnd: null,
    spendBaseline: null,
    baselineType: null,
    growthOnly: false,
    tiers: tiers.map((t, i) => ({
      tierNumber: i + 1,
      tierName: null,
      spendMin: t.spendMin,
      spendMax: null,
      rebateValue: t.rebateValue,
      rebateType: "percent_of_spend",
    })),
    ...over,
  }
}

function carveTerm(id: string): Row {
  return {
    id,
    termName: id,
    termType: "carve_out",
    appliesTo: "all_products",
    categories: [],
    cptCodes: [],
    rebateMethod: "cumulative",
    evaluationPeriod: "annual",
    effectiveStart: null,
    effectiveEnd: null,
    spendBaseline: null,
    baselineType: null,
    growthOnly: false,
    tiers: [],
  }
}

function contract(id: string, terms: Row[], over: Row = {}): Row {
  return {
    id,
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "f-1",
    contractType: "usage",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    expirationDate: new Date("2025-12-31T00:00:00Z"),
    complianceRate: null,
    currentMarketShare: null,
    capitalLineItems: [],
    productCategory: null,
    terms,
    ...over,
  }
}

const cog = (
  day: string,
  extendedPrice: number,
  vendorItemNo: string,
  extra: Row = {},
): Row => ({
  facilityId: "f-1",
  vendorId: "v-1",
  transactionDate: new Date(`${day}T00:00:00Z`),
  extendedPrice,
  quantity: 1,
  unitCost: extendedPrice,
  category: null,
  vendorItemNo,
  contractId: "c-1",
  matchStatus: "on_contract",
  ...extra,
})

const sumWhere = (pred: (r: Row) => boolean) =>
  Math.round(
    h.state.created.filter(pred).reduce((s, r) => s + Number(r.rebateEarned), 0) * 100,
  ) / 100
const isSpend = (r: Row) => String(r.notes).startsWith("[auto-accrual]")
const isCarve = (r: Row) => String(r.notes).startsWith("[auto-carve-out-accrual]")

beforeEach(() => {
  h.state.contracts.clear()
  h.state.cog = []
  h.state.pricing = []
  h.state.created = []
})

describe("spend rebate plus carve-out never pays twice on the same dollars", () => {
  it("a spend term at X% and carve lines at X% earn exactly the single-count figure", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [spendTerm("t-spend"), carveTerm("t-carve")]),
    )
    h.state.pricing = [
      {
        id: "p-1",
        vendorItemNo: "ABC-1",
        carveOutPercent: 0.04,
        createdAt: new Date("2025-01-01T00:00:00Z"),
      },
    ]
    h.state.cog = [
      cog("2025-03-10", 100_000, " abc-1 "),
      cog("2025-04-10", 50_000, "XYZ-9"),
    ]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const spend = sumWhere(isSpend)
    const carve = sumWhere(isCarve)
    expect(carve).toBeCloseTo(4_000, 2)
    expect(spend).toBeCloseTo(2_000, 2)
    expect(spend + carve).toBeCloseTo(0.04 * 150_000, 2)
    expect(spend).not.toBeCloseTo(carve, 2)
  })

  it("keeps carved SKUs in the spend base outside the carve-out term's window", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm("t-spend"),
        {
          ...carveTerm("t-carve"),
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2025-03-31T00:00:00Z"),
        },
      ]),
    )
    h.state.pricing = [
      {
        id: "p-1",
        vendorItemNo: "ABC-1",
        carveOutPercent: 0.04,
        createdAt: new Date("2025-01-01T00:00:00Z"),
      },
    ]
    h.state.cog = [cog("2025-03-10", 100_000, "ABC-1"), cog("2025-06-10", 100_000, "ABC-1")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    expect(sumWhere(isCarve)).toBeCloseTo(4_000, 2)
    expect(sumWhere(isSpend)).toBeCloseTo(4_000, 2)
  })

  it("leaves the spend base untouched when the contract has no carve-out term", async () => {
    h.state.contracts.set("c-1", contract("c-1", [spendTerm("t-spend")]))
    h.state.pricing = [
      {
        id: "p-1",
        vendorItemNo: "ABC-1",
        carveOutPercent: 0.04,
        createdAt: new Date("2025-01-01T00:00:00Z"),
      },
    ]
    h.state.cog = [cog("2025-03-10", 100_000, "ABC-1")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    expect(sumWhere(isSpend)).toBeCloseTo(4_000, 2)
  })
})

describe("stub spend is clipped by day to the term end", () => {
  it("a term ending on the 15th counts only spend through the 15th", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm(
          "t-spend",
          { effectiveEnd: new Date("2025-06-15T00:00:00Z") },
          [{ spendMin: 0, rebateValue: 0.02 }],
        ),
      ]),
    )
    h.state.cog = [
      cog("2025-03-01", 10_000, "A"),
      cog("2025-06-10", 10_000, "A"),
      cog("2025-06-15", 5_000, "A", { transactionDate: new Date("2025-06-15T18:00:00Z") }),
      cog("2025-06-20", 10_000, "A"),
      cog("2025-09-01", 10_000, "A"),
    ]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const rows = h.state.created.filter(isSpend)
    expect(rows).toHaveLength(1)
    expect((rows[0].payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-06-15")
    expect(Number(rows[0].rebateEarned)).toBeCloseTo(0.02 * 25_000, 2)
  })
})

describe("monthly-evaluated spend terms", () => {
  it("prorate the final partial month's thresholds", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm(
          "t-monthly",
          {
            evaluationPeriod: "monthly",
            effectiveEnd: new Date("2025-06-15T00:00:00Z"),
          },
          [
            { spendMin: 0, rebateValue: 0.01 },
            { spendMin: 10_000, rebateValue: 0.05 },
          ],
        ),
      ]),
    )
    h.state.cog = [
      cog("2025-05-10", 6_000, "A"),
      cog("2025-06-05", 6_000, "A"),
      cog("2025-06-20", 50_000, "A"),
    ]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const byMonth = new Map(
      h.state.created
        .filter(isSpend)
        .map((r) => [(r.payPeriodStart as Date).toISOString().slice(0, 7), Number(r.rebateEarned)]),
    )
    expect(byMonth.get("2025-05")).toBeCloseTo(60, 2)
    expect(byMonth.get("2025-06")).toBeCloseTo(300, 2)
    expect(byMonth.has("2025-07")).toBe(false)
  })

  it("two monthly terms emit one candidate per term, each carrying its own termId", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm("t-a", { evaluationPeriod: "monthly" }, [{ spendMin: 0, rebateValue: 0.03 }]),
        spendTerm("t-b", { evaluationPeriod: "monthly" }, [{ spendMin: 0, rebateValue: 0.02 }]),
      ]),
    )
    h.state.cog = [cog("2025-05-10", 10_000, "A")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const rows = h.state.created.filter(isSpend)
    expect(rows.every((r) => typeof r.termId === "string")).toBe(true)
    expect(rows.map((r) => r.termId).sort()).toEqual(["t-a", "t-b"])
    expect(sumWhere(isSpend)).toBeCloseTo(500, 2)
  })
})

function candidate(
  termId: string,
  start: string,
  end: string,
  rebateEarned: number,
): AccrualCandidate {
  const periodStart = new Date(`${start}T00:00:00Z`)
  const periodEnd = new Date(`${end}T00:00:00Z`)
  return {
    termId,
    periodStart,
    periodEnd,
    rebateEarned,
    emit: rebateEarned > 0,
    row: {
      contractId: "c-1",
      facilityId: "f-1",
      rebateEarned,
      rebateCollected: 0,
      payPeriodStart: periodStart,
      payPeriodEnd: periodEnd,
      collectionDate: null,
      notes: "[auto-accrual] candidate",
    },
  }
}

const collected = (termId: string, start: string, end: string, amount: number) => ({
  termId,
  payPeriodStart: new Date(`${start}T00:00:00Z`),
  payPeriodEnd: new Date(`${end}T00:00:00Z`),
  rebateEarned: amount,
})

describe("collected periods whose window later changes shape", () => {
  it("a contract extended after its stub was collected is not counted twice", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-03-15", 1_000),
    ])
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 4_000)],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(3_000, 2)
    expect(out.sumEarned + 1_000).toBeCloseTo(4_000, 2)
  })

  it("writes a negative true-up when the larger window recomputes below what was collected", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-03-15", 1_000),
    ])
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 600)],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(String(out.rows[0].notes)).toMatch(/^\[auto-true-up\] term:t-1/)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(-400, 2)
    expect(out.trueUps).toBe(1)
  })

  it("an exact-window collection plus an older contained stub reconcile together", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-03-15", 1_000),
      collected("t-1", "2025-01-01", "2025-12-31", 3_000),
    ])
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 4_000)],
      ledger,
    )
    expect(out.rows).toHaveLength(0)
    expect(out.sumEarned).toBe(0)
  })

  it("an evaluation-period change from annual to quarterly trues up against the collected year", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-12-31", 4_000),
    ])
    const out = reconcileWithCollected(
      [
        candidate("t-1", "2025-01-01", "2025-03-31", 1_000),
        candidate("t-1", "2025-04-01", "2025-06-30", 1_000),
        candidate("t-1", "2025-07-01", "2025-09-30", 1_000),
        candidate("t-1", "2025-10-01", "2025-12-31", 1_500),
      ],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(String(out.rows[0].notes)).toMatch(/^\[auto-true-up\] term:t-1/)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(500, 2)
    expect((out.rows[0].payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-12-31")
  })

  it("an evaluation-period change from quarterly to annual subtracts the collected quarters", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-03-31", 1_000),
      collected("t-1", "2025-04-01", "2025-06-30", 1_000),
    ])
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 4_500)],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(2_500, 2)
  })

  it("never reconciles across terms", () => {
    const ledger = collectedLedgerFromRows([
      collected("t-2", "2025-01-01", "2025-03-15", 1_000),
    ])
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 4_000)],
      ledger,
    )
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(4_000, 2)
  })
})

describe("leading partial period", () => {
  it("keeps full thresholds for a term that starts mid-period; only the trailing stub prorates", async () => {
    const { buildAccrualWindows } = await import("@/lib/contracts/recompute/accrual-windows")
    const grid = buildAccrualWindows({
      contractEffectiveDate: new Date("2025-01-16T00:00:00Z"),
      contractExpirationDate: new Date("2026-12-31T00:00:00Z"),
      evaluationPeriod: "annual",
      asOf: new Date("2026-06-01T00:00:00Z"),
    })
    expect(grid?.windows[0].coverage).toBe(1)
    expect(grid?.openTail?.coverage).toBe(1)
  })
})

describe("timeline re-budget mirrors the writer's windows", () => {
  it("lands the day-clipped stub on its final month", async () => {
    const { applyEvaluationRebudget } = await import(
      "@/lib/contracts/accrual-timeline/evaluation-rebudget"
    )
    const { spendWithin } = await import("@/lib/contracts/accrual-spend-filter")
    const rows = [
      { transactionDate: new Date("2025-03-01T00:00:00Z"), extendedPrice: 10_000 },
      { transactionDate: new Date("2025-06-10T00:00:00Z"), extendedPrice: 10_000 },
      { transactionDate: new Date("2025-06-20T00:00:00Z"), extendedPrice: 10_000 },
    ]
    const months = ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"]
    const series = months.map((m) => ({
      month: m,
      spend: m === "2025-03" ? 10_000 : m === "2025-06" ? 20_000 : 0,
    }))
    const perTermResults = [
      {
        termIndex: 0,
        series,
        rows: series.map((s) => ({
          month: s.month,
          spend: s.spend,
          cumulativeSpend: 0,
          accruedAmount: 0,
          tierAchieved: 0,
          rebatePercent: 0,
        })),
        config: {
          tiers: [{ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 2 }],
          method: "cumulative" as const,
          evaluationPeriod: "annual" as const,
        },
        spendInRange: (from: Date, to: Date) => spendWithin(rows, null, from, to),
      },
    ]
    const term = {
      effectiveStart: null,
      effectiveEnd: new Date("2025-06-15T00:00:00Z"),
    }
    const contractRow = {
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2025-12-31T00:00:00Z"),
    }
    applyEvaluationRebudget({
      perTermResults,
      termsWithTiers: [term] as unknown as Parameters<typeof applyEvaluationRebudget>[0]["termsWithTiers"],
      contract: contractRow as unknown as Parameters<typeof applyEvaluationRebudget>[0]["contract"],
      end: new Date("2025-12-31T00:00:00Z"),
    })
    const june = perTermResults[0].rows.find((r) => r.month === "2025-06")
    expect(june?.accruedAmount).toBeCloseTo(400, 2)
    expect(perTermResults[0].rows.reduce((s, r) => s + r.accruedAmount, 0)).toBeCloseTo(400, 2)
  })
})

describe("qualify on all matched spend, pay on non-carved spend", () => {
  const carvePricing = () => [
    {
      id: "p-1",
      vendorItemNo: "ABC-1",
      carveOutPercent: 0.04,
      createdAt: new Date("2025-01-01T00:00:00Z"),
    },
  ]

  it("carved spend lifts the spend term to tier 2 but only non-carved spend is paid at the tier-2 rate", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm("t-spend", {}, [
          { spendMin: 0, rebateValue: 0.02 },
          { spendMin: 100_000, rebateValue: 0.05 },
        ]),
        carveTerm("t-carve"),
      ]),
    )
    h.state.pricing = carvePricing()
    h.state.cog = [cog("2025-03-10", 80_000, "ABC-1"), cog("2025-04-10", 40_000, "XYZ-9")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const spendRows = h.state.created.filter(isSpend)
    expect(spendRows).toHaveLength(1)
    expect(String(spendRows[0].notes)).toContain("tier 2")
    expect(sumWhere(isSpend)).toBeCloseTo(0.05 * 40_000, 2)
    expect(sumWhere(isCarve)).toBeCloseTo(0.04 * 80_000, 2)
  })

  it("monthly-evaluated terms qualify on all matched spend and pay on the non-carved share", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm("t-monthly", { evaluationPeriod: "monthly" }, [
          { spendMin: 0, rebateValue: 0.01 },
          { spendMin: 10_000, rebateValue: 0.05 },
        ]),
        carveTerm("t-carve"),
      ]),
    )
    h.state.pricing = carvePricing()
    h.state.cog = [cog("2025-05-03", 9_000, "ABC-1"), cog("2025-05-20", 3_000, "XYZ-9")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    expect(sumWhere(isSpend)).toBeCloseTo(0.05 * 3_000, 2)
  })

  it("carved units count toward a volume tier but are not paid", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        {
          ...carveTerm("t-volume"),
          termType: "volume_rebate",
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              volumeMin: 0,
              volumeMax: 99,
              rebateValue: 5,
              rebateType: "fixed_rebate_per_unit",
            },
            {
              tierNumber: 2,
              tierName: null,
              spendMin: 100,
              spendMax: null,
              volumeMin: 100,
              volumeMax: null,
              rebateValue: 10,
              rebateType: "fixed_rebate_per_unit",
            },
          ],
        },
        carveTerm("t-carve"),
      ]),
    )
    h.state.pricing = carvePricing()
    h.state.cog = [
      cog("2025-03-10", 8_000, "ABC-1", { quantity: 80 }),
      cog("2025-04-10", 4_000, "XYZ-9", { quantity: 40 }),
    ]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    const isVolume = (r: Row) => String(r.notes).startsWith("[auto-volume-accrual]")
    expect(sumWhere(isVolume)).toBeCloseTo(40 * 10, 2)
    expect(String(h.state.created.find(isVolume)?.notes)).toContain("80 carved, unpaid")
  })

  it("pays nothing on the spend term when every SKU is carved, while the tier still progresses", async () => {
    h.state.contracts.set(
      "c-1",
      contract("c-1", [
        spendTerm("t-spend", {}, [
          { spendMin: 0, rebateValue: 0.02 },
          { spendMin: 50_000, rebateValue: 0.05 },
        ]),
        carveTerm("t-carve"),
      ]),
    )
    h.state.pricing = carvePricing()
    h.state.cog = [cog("2025-03-10", 80_000, "ABC-1")]

    await recomputeAccrualForContractWithFacility("c-1", "f-1")

    expect(sumWhere(isSpend)).toBe(0)
    expect(sumWhere(isCarve)).toBeCloseTo(3_200, 2)
  })
})

describe("overlap reconcile nets collected periods by overlap group", () => {
  it("an effective date moved from Jan 1 to Feb 1 on a quarterly term nets the collected Jan–Mar and Apr–Jun", async () => {
    const { buildAccrualWindows } = await import("@/lib/contracts/recompute/accrual-windows")
    const grid = buildAccrualWindows({
      contractEffectiveDate: new Date("2025-02-01T00:00:00Z"),
      contractExpirationDate: new Date("2025-12-31T00:00:00Z"),
      evaluationPeriod: "quarterly",
      asOf: new Date("2026-06-01T00:00:00Z"),
    })
    const amounts = [200, 500, 250, 100]
    const candidates = (grid?.windows ?? []).map((w, i) => ({
      ...candidate("t-1", "2025-01-01", "2025-01-02", amounts[i]),
      periodStart: w.periodStart,
      periodEnd: w.periodEnd,
    }))
    expect(candidates.map((c) => c.periodStart.toISOString().slice(0, 10))).toEqual([
      "2025-02-01",
      "2025-05-01",
      "2025-08-01",
      "2025-11-01",
    ])
    const ledger = collectedLedgerFromRows([
      collected("t-1", "2025-01-01", "2025-03-31", 300),
      collected("t-1", "2025-04-01", "2025-06-30", 300),
    ])

    const out = reconcileWithCollected(candidates, ledger)

    const trueUps = out.rows.filter((r) => String(r.notes).startsWith("[auto-true-up]"))
    expect(trueUps).toHaveLength(1)
    expect(Number(trueUps[0].rebateEarned)).toBeCloseTo(100, 2)
    expect((trueUps[0].payPeriodStart as Date).toISOString().slice(0, 10)).toBe("2025-01-01")
    expect((trueUps[0].payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-07-31")
    expect(out.rows).toHaveLength(3)
    expect(out.sumEarned + 600).toBeCloseTo(amounts.reduce((s, a) => s + a, 0), 2)
  })

  it("a legacy null-term stub that grows is netted against the single spend term", () => {
    const ledger = collectedLedgerFromRows([
      { termId: null, payPeriodStart: new Date("2025-01-01T00:00:00Z"), payPeriodEnd: new Date("2025-03-15T00:00:00Z"), rebateEarned: 1_000 },
    ])
    const grown = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 4_000)],
      ledger,
    )
    expect(grown.rows).toHaveLength(1)
    expect(grown.rows[0].termId).toBe("t-1")
    expect(Number(grown.rows[0].rebateEarned)).toBeCloseTo(3_000, 2)

    const shrunk = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 600)],
      ledger,
    )
    expect(shrunk.rows).toHaveLength(1)
    expect(String(shrunk.rows[0].notes)).toMatch(/^\[auto-true-up\] term:t-1/)
    expect(Number(shrunk.rows[0].rebateEarned)).toBeCloseTo(-400, 2)
  })

  it("a legacy null-term collected quarter overlapping two terms is netted once at contract level", () => {
    const ledger = collectedLedgerFromRows([
      { termId: null, payPeriodStart: new Date("2025-01-01T00:00:00Z"), payPeriodEnd: new Date("2025-03-31T00:00:00Z"), rebateEarned: 100 },
    ])
    const out = reconcileWithCollected(
      [
        candidate("t-a", "2025-01-01", "2025-03-31", 100),
        candidate("t-a", "2025-04-01", "2025-06-30", 120),
        candidate("t-a", "2025-07-01", "2025-09-30", 130),
        candidate("t-a", "2025-10-01", "2025-12-31", 140),
        candidate("t-b", "2025-01-01", "2025-12-31", 400),
      ],
      ledger,
    )
    const byTerm = (t: string | null) =>
      out.rows
        .filter((r) => (r.termId ?? null) === t)
        .map((r) => [(r.payPeriodStart as Date).toISOString().slice(0, 10), Number(r.rebateEarned)])
    expect(byTerm("t-b")).toEqual([])
    expect(byTerm("t-a")).toEqual([
      ["2025-04-01", 120],
      ["2025-07-01", 130],
      ["2025-10-01", 140],
    ])
    expect(byTerm(null)).toEqual([["2025-01-01", 400]])
    expect(out.rows.some((r) => String(r.notes).startsWith("[auto-true-up]"))).toBe(false)
    expect(out.sumEarned).toBeCloseTo(790, 2)
  })

  it("a January null-term collected row nets against both terms' Q1 candidates as one null-term remainder", () => {
    const ledger = collectedLedgerFromRows([
      { termId: null, payPeriodStart: new Date("2025-01-01T00:00:00Z"), payPeriodEnd: new Date("2025-01-31T00:00:00Z"), rebateEarned: 100 },
    ])
    const out = reconcileWithCollected(
      [
        candidate("t-a", "2025-01-01", "2025-03-31", 300),
        candidate("t-b", "2025-01-01", "2025-03-31", 60),
      ],
      ledger,
    )
    expect(out.rows).toHaveLength(1)
    const [row] = out.rows
    expect(row.termId).toBeNull()
    expect(Number(row.rebateEarned)).toBeCloseTo(260, 2)
    expect(String(row.notes)).toMatch(/^\[auto-accrual\] contract-level/)
    expect(row.collectionDate).toBeNull()
    expect((row.payPeriodStart as Date).toISOString().slice(0, 10)).toBe("2025-01-01")
    expect((row.payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-03-31")
    expect(out.trueUps).toBe(0)
    expect(out.sumEarned + 100).toBeCloseTo(360, 2)
  })

  it("an exact-quarter legacy null-term collected row against two terms emits one contract-level true-up", () => {
    const ledger = collectedLedgerFromRows([
      { termId: null, payPeriodStart: new Date("2025-01-01T00:00:00Z"), payPeriodEnd: new Date("2025-03-31T00:00:00Z"), rebateEarned: 100 },
    ])
    const out = reconcileWithCollected(
      [
        candidate("t-a", "2025-01-01", "2025-03-31", 500),
        candidate("t-b", "2025-01-01", "2025-03-31", 60),
        candidate("t-a", "2025-04-01", "2025-06-30", 120),
        candidate("t-b", "2025-04-01", "2025-06-30", 70),
      ],
      ledger,
    )
    expect(
      out.rows.map((r) => [r.termId ?? null, (r.payPeriodStart as Date).toISOString().slice(0, 10)]),
    ).toEqual([
      [null, "2025-01-01"],
      ["t-a", "2025-04-01"],
      ["t-b", "2025-04-01"],
    ])
    const trueUp = out.rows[0]
    expect(String(trueUp.notes)).toMatch(/^\[auto-true-up\] · recomputed \$560\.00 vs collected \$100\.00/)
    expect(Number(trueUp.rebateEarned)).toBeCloseTo(460, 2)
    expect(out.trueUps).toBe(1)

    const afterCollecting = reconcileWithCollected(
      [
        candidate("t-a", "2025-01-01", "2025-03-31", 500),
        candidate("t-b", "2025-01-01", "2025-03-31", 60),
      ],
      collectedLedgerFromRows([
        { termId: null, payPeriodStart: new Date("2025-01-01T00:00:00Z"), payPeriodEnd: new Date("2025-03-31T00:00:00Z"), rebateEarned: 100 },
        { termId: null, payPeriodStart: trueUp.payPeriodStart as Date, payPeriodEnd: trueUp.payPeriodEnd as Date, rebateEarned: 460 },
      ]),
    )
    expect(afterCollecting.rows).toEqual([])
  })

  it("reruns are idempotent, including after the emitted true-up is itself collected", () => {
    const candidates = [
      candidate("t-1", "2025-02-01", "2025-04-30", 200),
      candidate("t-1", "2025-05-01", "2025-07-31", 500),
      candidate("t-1", "2025-08-01", "2025-10-31", 250),
    ]
    const collectedRows = [
      collected("t-1", "2025-01-01", "2025-03-31", 300),
      collected("t-1", "2025-04-01", "2025-06-30", 300),
    ]
    const first = reconcileWithCollected(candidates, collectedLedgerFromRows(collectedRows))
    const second = reconcileWithCollected(candidates, collectedLedgerFromRows(collectedRows))
    expect(second).toEqual(first)

    const trueUp = first.rows.find((r) => String(r.notes).startsWith("[auto-true-up]"))
    expect(trueUp).toBeDefined()
    const afterCollecting = reconcileWithCollected(
      candidates,
      collectedLedgerFromRows([
        ...collectedRows,
        {
          termId: "t-1",
          payPeriodStart: trueUp?.payPeriodStart as Date,
          payPeriodEnd: trueUp?.payPeriodEnd as Date,
          rebateEarned: Number(trueUp?.rebateEarned),
        },
      ]),
    )
    expect(afterCollecting.rows).toHaveLength(1)
    expect(Number(afterCollecting.rows[0].rebateEarned)).toBeCloseTo(250, 2)
    expect(afterCollecting.trueUps).toBe(0)
  })

  it("logs a collected entry that no recomputed period overlaps instead of dropping it silently", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const ledger = {
      ...collectedLedgerFromRows([collected("t-1", "2024-01-01", "2024-12-31", 900)]),
      contractId: "c-1",
    }
    const out = reconcileWithCollected(
      [candidate("t-1", "2025-01-01", "2025-12-31", 400)],
      ledger,
    )
    expect(Number(out.rows[0].rebateEarned)).toBeCloseTo(400, 2)
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("[reconcileWithCollected]"),
      expect.objectContaining({ contractId: "c-1", termId: "t-1", collected: 900 }),
    )
    errorSpy.mockRestore()
  })
})
