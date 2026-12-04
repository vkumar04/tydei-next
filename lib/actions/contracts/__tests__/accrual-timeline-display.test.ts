import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  cogFindManyMock,
  contractFindUniqueMock,
  rebateFindManyMock,
  contractPricingFindManyMock,
} = vi.hoisted(() => ({
  cogFindManyMock: vi.fn(),
  contractFindUniqueMock: vi.fn(),
  rebateFindManyMock: vi.fn(),
  contractPricingFindManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirstOrThrow: contractFindUniqueMock,
    },
    cOGRecord: {
      findMany: cogFindManyMock,
    },
    rebate: {
      findMany: rebateFindManyMock,
    },
    contractPricing: {
      findMany: contractPricingFindManyMock,
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  })),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"

const baseContract = {
  id: "c-1",
  vendorId: "v-1",
  facilityId: "fac-1",
  contractType: "usage",
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  expirationDate: new Date("2025-06-30T00:00:00Z"),
}

beforeEach(() => {
  vi.clearAllMocks()
  rebateFindManyMock.mockResolvedValue([])
  contractPricingFindManyMock.mockResolvedValue([])
})

describe("getAccrualTimeline — Rate column scaling (Charles W1.S)", () => {
  it("renders raw fractional rebateValue (0.03) as scaled percent (3) on output", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [
        {
          id: "term-1",
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "annual",
          effectiveStart: null,
          effectiveEnd: null,
          createdAt: new Date("2025-01-01T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              rebateValue: 0.03,
              rebateType: "percent_of_spend",
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 215754,
      },
    ])

    const result = await getAccrualTimeline("c-1")

    const year = result.rows.find((r) => r.month === "2025")
    expect(year).toBeDefined()
    expect(year?.spend).toBe(215754)
    expect(year?.tierAchieved).toBe(1)
    expect(year?.rebatePercent).toBeCloseTo(3, 5)
    expect(year?.accruedAmount).toBeCloseTo(215754 * 0.03, 2)
  })

  it("scales every percent tier consistently across a multi-month series", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [
        {
          id: "term-1",
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: null,
          effectiveEnd: null,
          createdAt: new Date("2025-01-01T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              rebateValue: 0.025,
              rebateType: "percent_of_spend",
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2025-01-10T00:00:00Z"), extendedPrice: 100_000 },
      { transactionDate: new Date("2025-02-10T00:00:00Z"), extendedPrice: 200_000 },
      { transactionDate: new Date("2025-03-10T00:00:00Z"), extendedPrice: 300_000 },
    ])

    const result = await getAccrualTimeline("c-1")

    for (const row of result.rows.filter((r) => r.spend > 0)) {
      expect(row.rebatePercent).toBeCloseTo(2.5, 5)
      expect(row.accruedAmount).toBeCloseTo(row.spend * 0.025, 2)
    }
  })

  it("does not scale non-percent rebate types (fixed_rebate stays raw)", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [
        {
          id: "term-1",
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "annual",
          effectiveStart: null,
          effectiveEnd: null,
          createdAt: new Date("2025-01-01T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              rebateValue: 500,
              rebateType: "fixed_rebate",
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2025-01-15T00:00:00Z"), extendedPrice: 100_000 },
    ])

    const result = await getAccrualTimeline("c-1")
    expect(result.rows.length).toBeGreaterThan(0)
  })
})

describe("getAccrualTimeline — carve-out placeholder tiers excluded from tier walk (bugs.rtfd 2026-06-11 A1)", () => {
  const placeholderTerm = (termType: "carve_out") => ({
    id: "term-1",
    termType,
    termName: `${termType} term`,
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "monthly",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: null,
        rebateValue: 0,
        rebateType: "percent_of_spend",
      },
    ],
  })

  const climbingSpend = [
    { transactionDate: new Date("2025-01-10T00:00:00Z"), extendedPrice: 100_000 },
    { transactionDate: new Date("2025-02-10T00:00:00Z"), extendedPrice: 200_000 },
    { transactionDate: new Date("2025-03-10T00:00:00Z"), extendedPrice: 300_000 },
  ]

  it("carve_out: never walks the placeholder ladder — overlay-only rows with tierAchieved 0", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [placeholderTerm("carve_out")],
    })
    cogFindManyMock.mockResolvedValue(climbingSpend)
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 1234.56,
        payPeriodEnd: new Date("2025-03-31T00:00:00Z"),
        notes: "[auto-carve-out-accrual] term:term-1",
      },
    ])

    const result = await getAccrualTimeline("c-1")

    expect(result.rows.length).toBe(1)
    const row = result.rows[0]
    expect(row.month).toBe("2025-03")
    expect(row.accruedAmount).toBeCloseTo(1234.56, 2)
    for (const r of result.rows) {
      expect(r.tierAchieved).toBe(0)
      expect(r.rebatePercent).toBe(0)
    }
  })

  it("tie_in CONTRACT with a carve_out placeholder term: ladder excluded — no tier-walk rows", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      contractType: "tie_in",
      terms: [placeholderTerm("carve_out")],
    })
    cogFindManyMock.mockResolvedValue(climbingSpend)
    rebateFindManyMock.mockResolvedValue([])

    const result = await getAccrualTimeline("c-1")

    expect(result.rows).toEqual([])
  })
})

describe("getAccrualTimeline — carve-out-only timeline gets real spend months + term cadence (bugs.rtfd 2026-06-12 R3)", () => {
  const carveOutTerm = {
    id: "term-co",
    termType: "carve_out",
    termName: "Mako Carve-Out",
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "semi_annual",
    appliesTo: "specific_items",
    categories: [] as string[],
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: null,
        rebateValue: 0,
        rebateType: "percent_of_spend",
      },
    ],
  }

  const carvedPricingLines = [
    { vendorItemNo: "MAKO-123" },
    { vendorItemNo: "KNEE-9" },
  ]

  const carvedCogRows = [
    { transactionDate: new Date("2025-01-15T00:00:00Z"), extendedPrice: 10_000, vendorItemNo: "mako-123" },
    { transactionDate: new Date("2025-02-15T00:00:00Z"), extendedPrice: 20_000, vendorItemNo: "MAKO-123 " },
    { transactionDate: new Date("2025-03-15T00:00:00Z"), extendedPrice: 30_000, vendorItemNo: "KNEE-9" },
    { transactionDate: new Date("2025-04-15T00:00:00Z"), extendedPrice: 40_000, vendorItemNo: "Mako-123" },
    { transactionDate: new Date("2025-05-20T00:00:00Z"), extendedPrice: 99_999, vendorItemNo: "OTHER-SKU" },
    { transactionDate: new Date("2025-06-15T00:00:00Z"), extendedPrice: 50_000, vendorItemNo: "knee-9" },
    { transactionDate: new Date("2025-07-15T00:00:00Z"), extendedPrice: 70_000, vendorItemNo: "MAKO-123" },
  ]

  const semiAnnualWriterRows = [
    {
      rebateEarned: 4389.87,
      payPeriodEnd: new Date("2025-06-30T23:59:59Z"),
      notes: "[auto-carve-out-accrual] term:term-co · 14487 carve lines · $4389.87",
    },
    {
      rebateEarned: 34000.13,
      payPeriodEnd: new Date("2025-12-31T23:59:59Z"),
      notes: "[auto-carve-out-accrual] term:term-co · 14487 carve lines · $34000.13",
    },
  ]

  const carveOutOnlyContract = {
    ...baseContract,
    contractType: "tie_in",
    expirationDate: new Date("2025-12-31T00:00:00Z"),
    terms: [carveOutTerm],
  }

  it("renders every contract month with real carved-SKU spend, lands both period accruals, resets cumulative at H1/H2, names the term", async () => {
    contractFindUniqueMock.mockResolvedValue(carveOutOnlyContract)
    contractPricingFindManyMock.mockResolvedValue(carvedPricingLines)
    cogFindManyMock.mockResolvedValue(carvedCogRows)
    rebateFindManyMock.mockResolvedValue(semiAnnualWriterRows)

    const result = await getAccrualTimeline("c-1")

    expect(result.rows.map((r) => r.month)).toEqual([
      "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06",
      "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12",
    ])
    expect(result.rows.map((r) => r.spend)).toEqual([
      10_000, 20_000, 30_000, 40_000, 0, 50_000, 70_000, 0, 0, 0, 0, 0,
    ])

    expect(result.cumulativeReset).toBe("semi_annual")
    const jun = result.rows.find((r) => r.month === "2025-06")
    const jul = result.rows.find((r) => r.month === "2025-07")
    const dec = result.rows.find((r) => r.month === "2025-12")
    expect(jun?.cumulativeSpend).toBe(150_000)
    expect(jul?.cumulativeSpend).toBe(70_000)
    expect(dec?.cumulativeSpend).toBe(70_000)

    expect(jun?.accruedAmount).toBeCloseTo(4389.87, 2)
    expect(dec?.accruedAmount).toBeCloseTo(34000.13, 2)

    for (const r of result.rows) {
      expect(r.tierAchieved).toBe(0)
      expect(r.rebatePercent).toBe(0)
    }

    const junContribution = jun?.termContributions.find(
      (c) => c.termIndex === 0,
    )
    expect(junContribution).toBeDefined()
    expect(junContribution?.accruedAmount).toBeCloseTo(4389.87, 2)
    expect(junContribution?.tierAchieved).toBe(0)

    expect(result.termLabels).toEqual([
      {
        termIndex: 0,
        termName: "Mako Carve-Out",
        evaluationPeriod: "semi_annual",
      },
    ])
  })

  it("mirrors the writer's COG scoping — carved pricing lines, contract-or-vendor-pinned rows, matched statuses only", async () => {
    contractFindUniqueMock.mockResolvedValue(carveOutOnlyContract)
    contractPricingFindManyMock.mockResolvedValue(carvedPricingLines)
    cogFindManyMock.mockResolvedValue(carvedCogRows)
    rebateFindManyMock.mockResolvedValue(semiAnnualWriterRows)

    await getAccrualTimeline("c-1")

    expect(contractPricingFindManyMock).toHaveBeenCalledTimes(1)
    const pricingWhere = contractPricingFindManyMock.mock.calls[0][0]?.where
    expect(pricingWhere).toEqual({
      contractId: "c-1",
      carveOutPercent: { not: null },
    })

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    const cogWhere = cogFindManyMock.mock.calls[0][0]?.where
    expect(cogWhere?.facilityId).toBe("fac-1")
    expect(cogWhere?.OR).toEqual([
      { contractId: "c-1" },
      { contractId: null, vendorId: { in: ["v-1"] } },
    ])
    expect(cogWhere?.matchStatus).toEqual({
      in: ["on_contract", "price_variance"],
    })
  })

  it("skips the COG fetch entirely when the contract has no carved pricing lines (writer basis empty)", async () => {
    contractFindUniqueMock.mockResolvedValue(carveOutOnlyContract)
    contractPricingFindManyMock.mockResolvedValue([])
    cogFindManyMock.mockResolvedValue(carvedCogRows)
    rebateFindManyMock.mockResolvedValue(semiAnnualWriterRows)

    const result = await getAccrualTimeline("c-1")

    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(result.rows.map((r) => r.month)).toEqual(["2025-06", "2025-12"])
    expect(result.rows.every((r) => r.spend === 0)).toBe(true)
  })

  it("respects the term's effective window when bucketing carved spend (effectiveEnd inclusive of its whole day, like the writer)", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...carveOutOnlyContract,
      terms: [
        {
          ...carveOutTerm,
          effectiveStart: new Date("2025-03-01T00:00:00Z"),
          effectiveEnd: new Date("2025-06-30T00:00:00Z"),
        },
      ],
    })
    contractPricingFindManyMock.mockResolvedValue(carvedPricingLines)
    cogFindManyMock.mockResolvedValue([
      ...carvedCogRows,
      {
        transactionDate: new Date("2025-06-30T18:00:00Z"),
        extendedPrice: 5_000,
        vendorItemNo: "MAKO-123",
      },
    ])
    rebateFindManyMock.mockResolvedValue([semiAnnualWriterRows[0]])

    const result = await getAccrualTimeline("c-1")

    const spendByMonth = new Map(result.rows.map((r) => [r.month, r.spend]))
    expect(spendByMonth.get("2025-01") ?? 0).toBe(0)
    expect(spendByMonth.get("2025-02") ?? 0).toBe(0)
    expect(spendByMonth.get("2025-03")).toBe(30_000)
    expect(spendByMonth.get("2025-04")).toBe(40_000)
    expect(spendByMonth.get("2025-06")).toBe(55_000)
    expect(spendByMonth.get("2025-07") ?? 0).toBe(0)
  })
})

describe("getAccrualTimeline — dispatcher-only term types overlay instead of blank (2026-06-11 A1 review)", () => {
  const dispatcherTerm = (termType: "po_rebate" | "payment_rebate") => ({
    id: "term-1",
    termType,
    termName: `${termType} term`,
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "monthly",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 10,
        spendMax: null,
        rebateValue: 250,
        rebateType: "fixed_rebate",
      },
    ],
  })

  it("po_rebate-only contract surfaces persisted [auto-po-accrual] rows", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [dispatcherTerm("po_rebate")],
    })
    cogFindManyMock.mockResolvedValue([])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 250,
        payPeriodEnd: new Date("2025-02-28T00:00:00Z"),
        notes: "[auto-po-accrual] term:term-1",
      },
    ])

    const result = await getAccrualTimeline("c-1")

    expect(result.rows.length).toBe(1)
    expect(result.rows[0].month).toBe("2025-02")
    expect(result.rows[0].accruedAmount).toBeCloseTo(250, 2)
  })

  it("payment_rebate-only contract surfaces persisted [auto-invoice-accrual] rows", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [dispatcherTerm("payment_rebate")],
    })
    cogFindManyMock.mockResolvedValue([])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 99.5,
        payPeriodEnd: new Date("2025-04-30T00:00:00Z"),
        notes: "[auto-invoice-accrual] term:term-1",
      },
    ])

    const result = await getAccrualTimeline("c-1")

    expect(result.rows.length).toBe(1)
    expect(result.rows[0].month).toBe("2025-04")
    expect(result.rows[0].accruedAmount).toBeCloseTo(99.5, 2)
  })
})

describe("getAccrualTimeline — overlay term rate attribution (bugs.rtfd 2026-06-11 A2)", () => {
  const spendTerm = {
    id: "term-spend",
    termType: "spend_rebate",
    termName: "Distal Extremities Rebate",
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "monthly",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: null,
        rebateValue: 0.02,
        rebateType: "percent_of_spend",
      },
    ],
  }
  const marketShareTerm = {
    id: "term-ms",
    termType: "market_share",
    termName: "Qualified Annual Spend Rebate",
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "annual",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-02T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: 60,
        rebateValue: 0.05,
        rebateType: "percent_of_spend",
      },
      {
        tierNumber: 2,
        tierName: null,
        spendMin: 60,
        spendMax: 80,
        rebateValue: 0.09,
        rebateType: "percent_of_spend",
      },
      {
        tierNumber: 3,
        tierName: null,
        spendMin: 80,
        spendMax: null,
        rebateValue: 0.11,
        rebateType: "percent_of_spend",
      },
    ],
  }

  it("market-share overlay contribution carries the achieved tier's scaled rate; the spend term keeps its own", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, marketShareTerm],
    })
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 100_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 84557,
        payPeriodEnd: new Date("2025-01-31T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=70.5% (period) · tier 2 · spend=$939522.22 → $84557.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")
    const row = result.rows.find((r) => r.month === "2025-01")
    expect(row).toBeDefined()

    const ms = row?.termContributions.find((c) => c.termIndex === 1)
    expect(ms).toBeDefined()
    expect(ms?.accruedAmount).toBeCloseTo(84557, 2)
    expect(ms?.tierAchieved).toBe(2)
    expect(ms?.rebatePercent).toBeCloseTo(9, 5)

    const spend = row?.termContributions.find((c) => c.termIndex === 0)
    expect(spend).toBeDefined()
    expect(spend?.rebatePercent).toBeCloseTo(2, 5)
    expect(spend?.tierAchieved).toBe(1)
    expect(spend?.accruedAmount).toBeCloseTo(100_000 * 0.02, 2)
  })

  it("merge branch: when a higher-tier overlay row joins an existing contribution, the rate updates with it", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, marketShareTerm],
    })
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 100_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 1000,
        payPeriodEnd: new Date("2025-01-15T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=55.0% (period) · tier 1 · spend=$20000.00 → $1000.00",
      },
      {
        rebateEarned: 84557,
        payPeriodEnd: new Date("2025-01-31T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=70.5% (period) · tier 2 · spend=$939522.22 → $84557.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")
    const row = result.rows.find((r) => r.month === "2025-01")
    const ms = row?.termContributions.find((c) => c.termIndex === 1)
    expect(ms?.accruedAmount).toBeCloseTo(85557, 2)
    expect(ms?.tierAchieved).toBe(2)
    expect(ms?.rebatePercent).toBeCloseTo(9, 5)
  })

  it("non-percent (flat-dollar) overlay tiers keep rebatePercent 0 — a dollar payout must not render as %", async () => {
    const flatDollarMarketShareTerm = {
      ...marketShareTerm,
      tiers: marketShareTerm.tiers.map((t) => ({
        ...t,
        rebateValue: 5000,
        rebateType: "fixed_rebate",
      })),
    }
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, flatDollarMarketShareTerm],
    })
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 100_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 5000,
        payPeriodEnd: new Date("2025-01-31T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=70.5% · tier 2 · $5000.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")
    const row = result.rows.find((r) => r.month === "2025-01")
    const ms = row?.termContributions.find((c) => c.termIndex === 1)
    expect(ms?.accruedAmount).toBeCloseTo(5000, 2)
    expect(ms?.tierAchieved).toBe(2)
    expect(ms?.rebatePercent).toBe(0)
  })
})

describe("getAccrualTimeline — market-share-only contracts (bugs.rtfd 2026-06-11 A4)", () => {
  const marketShareOnlyTerm = {
    id: "term-ms",
    termType: "market_share",
    termName: "Qualified Annual Spend Rebate",
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "annual",
    appliesTo: "specific_category",
    categories: ["Joint Replacement"],
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: 60,
        rebateValue: 0.05,
        rebateType: "percent_of_spend",
      },
      {
        tierNumber: 2,
        tierName: null,
        spendMin: 60,
        spendMax: 80,
        rebateValue: 0.09,
        rebateType: "percent_of_spend",
      },
      {
        tierNumber: 3,
        tierName: null,
        spendMin: 80,
        spendMax: null,
        rebateValue: 0.11,
        rebateType: "percent_of_spend",
      },
    ],
  }

  const sixMonthsSpend = [10_000, 20_000, 30_000, 40_000, 50_000, 60_000].map(
    (extendedPrice, i) => ({
      transactionDate: new Date(
        `2025-0${i + 1}-15T00:00:00Z`,
      ),
      extendedPrice,
      category: "Joint Replacement",
    }),
  )

  it("renders every COG month with real bucketed spend, tier 2 / 9% on accrual months, term label, and annual cadence", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [marketShareOnlyTerm],
    })
    cogFindManyMock.mockResolvedValue(sixMonthsSpend)
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 2700,
        payPeriodEnd: new Date("2025-03-31T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=70.5% (period) · tier 2 · spend=$30000.00 → $2700.00",
      },
      {
        rebateEarned: 8100,
        payPeriodEnd: new Date("2025-06-30T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=72.0% (period) · tier 2 · spend=$90000.00 → $8100.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")

    expect(result.rows.map((r) => r.month)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
      "2025-04",
      "2025-05",
      "2025-06",
    ])
    expect(result.rows.map((r) => r.spend)).toEqual([
      10_000, 20_000, 30_000, 40_000, 50_000, 60_000,
    ])
    expect(result.rows[5].cumulativeSpend).toBe(210_000)
    expect(result.cumulativeReset).toBe("annual")

    const mar = result.rows.find((r) => r.month === "2025-03")
    expect(mar?.accruedAmount).toBeCloseTo(2700, 2)
    expect(mar?.tierAchieved).toBe(2)
    expect(mar?.rebatePercent).toBeCloseTo(9, 5)
    expect(mar?.achievedRebateType).toBe("percent_of_spend")
    expect(mar?.achievedRebateValue).toBeCloseTo(0.09, 8)
    const jun = result.rows.find((r) => r.month === "2025-06")
    expect(jun?.accruedAmount).toBeCloseTo(8100, 2)
    expect(jun?.tierAchieved).toBe(2)
    expect(jun?.rebatePercent).toBeCloseTo(9, 5)

    const marContribution = mar?.termContributions.find(
      (c) => c.termIndex === 0,
    )
    expect(marContribution).toBeDefined()
    expect(marContribution?.accruedAmount).toBeCloseTo(2700, 2)
    expect(marContribution?.tierAchieved).toBe(2)
    expect(marContribution?.rebatePercent).toBeCloseTo(9, 5)

    expect(result.termLabels).toEqual([
      {
        termIndex: 0,
        termName: "Qualified Annual Spend Rebate",
        evaluationPeriod: "annual",
      },
    ])

    const jan = result.rows.find((r) => r.month === "2025-01")
    expect(jan?.accruedAmount).toBe(0)
    expect(jan?.tierAchieved).toBe(0)
  })

  it("scopes the COG fetch through the canonical helpers — accrual spend basis + category IN filter", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [marketShareOnlyTerm],
    })
    cogFindManyMock.mockResolvedValue(sixMonthsSpend)
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 2700,
        payPeriodEnd: new Date("2025-03-31T00:00:00Z"),
        notes: "[auto-threshold-accrual] term:term-ms · tier 2 · $2700.00",
      },
    ])

    await getAccrualTimeline("c-1")

    const unionCalls = cogFindManyMock.mock.calls.filter(
      (c) => c[0]?.select?.category === true,
    )
    expect(unionCalls).toHaveLength(1)
    const where = unionCalls[0][0]?.where
    expect(where?.vendorId).toEqual({ in: ["v-1"] })
    expect(where?.OR).toEqual([{ contractId: null }, { contractId: "c-1" }])
    expect(where?.contractId).toBeUndefined()
    expect(where?.matchStatus).toBeUndefined()
    expect(where?.category).toEqual({ in: ["Joint Replacement"] })
    expect(where?.facilityId).toBe("fac-1")
  })

  it("keeps accrual months that fall outside the COG spend window and preserves semi_annual cadence", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      expirationDate: new Date("2025-12-31T00:00:00Z"),
      terms: [
        { ...marketShareOnlyTerm, evaluationPeriod: "semi_annual" },
      ],
    })
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-06-15T00:00:00Z"),
        extendedPrice: 50_000,
        category: "Joint Replacement",
      },
      {
        transactionDate: new Date("2025-07-15T00:00:00Z"),
        extendedPrice: 70_000,
        category: "Joint Replacement",
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 4500,
        payPeriodEnd: new Date("2025-06-30T00:00:00Z"),
        notes: "[auto-threshold-accrual] term:term-ms · tier 2 · $4500.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")

    expect(result.cumulativeReset).toBe("semi_annual")
    const jun = result.rows.find((r) => r.month === "2025-06")
    const jul = result.rows.find((r) => r.month === "2025-07")
    expect(jun?.cumulativeSpend).toBe(50_000)
    expect(jul?.cumulativeSpend).toBe(70_000)
    expect(jun?.accruedAmount).toBeCloseTo(4500, 2)
  })
})

describe("getAccrualTimeline — market-share visibility + share column (bugs.rtfd 2026-06-13 M)", () => {
  const spendTerm = {
    id: "term-spend",
    termType: "spend_rebate",
    termName: "Annual Spend Rebate",
    appliesTo: "all_products",
    categories: [],
    cptCodes: [],
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "monthly",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: 0,
        spendMax: null,
        rebateValue: 0.02,
        rebateType: "percent_of_spend",
      },
    ],
  }
  const msTerm = (thresholdPercent: number) => ({
    id: "term-ms",
    termType: "market_share",
    termName: "Market Share Rebate",
    appliesTo: "all_products",
    categories: [],
    cptCodes: [],
    rebateMethod: "cumulative" as const,
    evaluationPeriod: "annual",
    effectiveStart: null,
    effectiveEnd: null,
    createdAt: new Date("2025-01-02T00:00:00Z"),
    tiers: [
      {
        tierNumber: 1,
        tierName: null,
        spendMin: thresholdPercent,
        spendMax: null,
        rebateValue: 0.07,
        rebateType: "percent_of_spend",
      },
    ],
  })

  const installCogRows = (
    rows: Array<{
      vendorId: string
      transactionDate: Date
      extendedPrice: number
      category: string | null
    }>,
  ) => {
    cogFindManyMock.mockImplementation(
      async (args: { where?: { vendorId?: { in: string[] } } }) => {
        const vendorFilter = args?.where?.vendorId
        return rows.filter(
          (r) => !vendorFilter || vendorFilter.in.includes(r.vendorId),
        )
      },
    )
  }

  type Row = {
    month: string
    accruedAmount: number
    marketSharePercent: number | null
    termContributions: Array<{
      termIndex: number
      accruedAmount: number
      tierAchieved: number
      rebatePercent: number
    }>
  }

  it("below-threshold share: term label + $0 window contribution + share column all render despite ZERO persisted rows", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, msTerm(70)],
    })
    installCogRows([
      {
        vendorId: "v-1",
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 30_000,
        category: null,
      },
      {
        vendorId: "v-other",
        transactionDate: new Date("2025-01-20T00:00:00Z"),
        extendedPrice: 70_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([])

    const result = await getAccrualTimeline("c-1")

    expect(
      result.termLabels.map((l: { termName: string }) => l.termName),
    ).toEqual(["Annual Spend Rebate", "Market Share Rebate"])

    const rows = result.rows as unknown as Row[]
    for (const m of ["2025-01", "2025-02", "2025-06"]) {
      expect(rows.find((r) => r.month === m)?.marketSharePercent).toBeCloseTo(
        30,
        5,
      )
    }
    const jun = rows.find((r) => r.month === "2025-06")
    const ms = jun?.termContributions.find((c) => c.termIndex === 1)
    expect(ms).toEqual({
      termIndex: 1,
      accruedAmount: 0,
      tierAchieved: 0,
      rebatePercent: 0,
    })
    const msTotal = rows.reduce(
      (s, r) =>
        s +
        r.termContributions
          .filter((c) => c.termIndex === 1)
          .reduce((s2, c) => s2 + c.accruedAmount, 0),
      0,
    )
    expect(msTotal).toBe(0)
  })

  it("above-threshold share with no persisted row yet: window contribution shows tier 1 · 7% (Charles's missing rate)", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, msTerm(70)],
    })
    installCogRows([
      {
        vendorId: "v-1",
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 80_000,
        category: null,
      },
      {
        vendorId: "v-other",
        transactionDate: new Date("2025-01-20T00:00:00Z"),
        extendedPrice: 20_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([])

    const result = await getAccrualTimeline("c-1")
    const rows = result.rows as unknown as Row[]
    expect(rows.find((r) => r.month === "2025-03")?.marketSharePercent).toBeCloseTo(
      80,
      5,
    )
    const jun = rows.find((r) => r.month === "2025-06")
    const ms = jun?.termContributions.find((c) => c.termIndex === 1)
    expect(ms).toMatchObject({
      termIndex: 1,
      accruedAmount: 0,
      tierAchieved: 1,
    })
    expect(ms?.rebatePercent).toBeCloseTo(7, 5)
  })

  it("persisted writer rows stay authoritative — no duplicate window-end contribution", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm, msTerm(70)],
    })
    installCogRows([
      {
        vendorId: "v-1",
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 80_000,
        category: null,
      },
      {
        vendorId: "v-other",
        transactionDate: new Date("2025-01-20T00:00:00Z"),
        extendedPrice: 20_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        rebateEarned: 5600,
        payPeriodEnd: new Date("2025-06-30T00:00:00Z"),
        notes:
          "[auto-threshold-accrual] term:term-ms · currentMarketShare=80.0% (period) · tier 1 · spend=$80000.00 → $5600.00",
      },
    ])

    const result = await getAccrualTimeline("c-1")
    const rows = result.rows as unknown as Row[]
    const jun = rows.find((r) => r.month === "2025-06")
    const msContributions = jun?.termContributions.filter(
      (c) => c.termIndex === 1,
    )
    expect(msContributions).toHaveLength(1)
    expect(msContributions?.[0]).toMatchObject({
      termIndex: 1,
      accruedAmount: 5600,
      tierAchieved: 1,
    })
    expect(msContributions?.[0]?.rebatePercent).toBeCloseTo(7, 5)
  })

  it("contracts without a market_share term keep marketSharePercent null on every row", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [spendTerm],
    })
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-01-15T00:00:00Z"),
        extendedPrice: 10_000,
        category: null,
      },
    ])
    rebateFindManyMock.mockResolvedValue([])

    const result = await getAccrualTimeline("c-1")
    const rows = result.rows as unknown as Row[]
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.marketSharePercent).toBeNull()
    }
  })
})

describe("getAccrualTimeline — multi-term spend not double-counted + per-period cumulative (bugs.rtfd 2026-06-13)", () => {
  it("two all-products annual terms: Spend column counts once and Cumulative resets per year", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      effectiveDate: new Date("2024-01-01T00:00:00Z"),
      expirationDate: new Date("2025-12-31T00:00:00Z"),
      terms: [
        { id: "term-a", rebateMethod: "cumulative" as const, evaluationPeriod: "annual",
          appliesTo: "all_products", categories: [], effectiveStart: null, effectiveEnd: null,
          createdAt: new Date("2024-01-01T00:00:00Z"),
          tiers: [{ tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.03, rebateType: "percent_of_spend" }] },
        { id: "term-b", rebateMethod: "cumulative" as const, evaluationPeriod: "annual",
          appliesTo: "all_products", categories: [], effectiveStart: null, effectiveEnd: null,
          createdAt: new Date("2024-01-01T00:00:00Z"),
          tiers: [{ tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" }] },
      ],
    })
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2024-06-15T00:00:00Z"), extendedPrice: 1_000_000 },
      { transactionDate: new Date("2025-06-15T00:00:00Z"), extendedPrice: 2_000_000 },
    ])

    const result = await getAccrualTimeline("c-1")
    const y2024 = result.rows.find((r) => r.month === "2024")
    const y2025 = result.rows.find((r) => r.month === "2025")
    expect(y2024?.spend).toBe(1_000_000)
    expect(y2025?.spend).toBe(2_000_000)
    expect(y2024?.cumulativeSpend).toBe(1_000_000)
    expect(y2025?.cumulativeSpend).toBe(2_000_000)
    expect(y2024?.accruedAmount).toBeCloseTo(50_000, 2)
  })
})
