import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractRow = {
  status: string
  totalValue: number
  expirationDate: Date | null
  marketShareCommitment: number | null
  currentMarketShare: number | null
}

type CogRow = {
  transactionDate: Date
  extendedPrice: number
}

type AlertRow = {
  id: string
  status: "new_alert" | "read" | "resolved" | "dismissed"
  severity: "low" | "medium" | "high"
  alertType: string
  metadata: Record<string, unknown>
  createdAt: Date
}

let contractRows: ContractRow[] = []
let cogRows: CogRow[] = []
let alertRows: AlertRow[] = []
type RebateRow = {
  payPeriodStart?: Date
  payPeriodEnd: Date | null
  rebateEarned: number
  collectionDate: Date | null
  rebateCollected: number
}

let rebateRows: RebateRow[] = []

function yieldContracts(args: unknown) {
  const where = (
    args as { select: { rebates: { where: { payPeriodEnd: { gte: Date; lte: Date } } } } }
  ).select.rebates.where.payPeriodEnd
  const rebates = rebateRows
    .filter((r) => r.payPeriodEnd && r.payPeriodEnd >= where.gte && r.payPeriodEnd <= where.lte)
    .map((r) => ({
      payPeriodStart: r.payPeriodStart ?? r.payPeriodEnd,
      payPeriodEnd: r.payPeriodEnd,
      rebateEarned: r.rebateEarned,
    }))
  return rebates.length > 0
    ? [{ id: "c-1", facilityId: "fac-1", contractFacilities: [], rebates }]
    : []
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async (args?: { where?: { AND?: unknown } }) =>
        args?.where?.AND ? yieldContracts(args) : contractRows,
      ),
    },
    cOGRecord: {
      groupBy: vi.fn(async () => []),
      aggregate: vi.fn(
        async ({
          where,
        }: {
          where: { transactionDate?: { gte?: Date; lte?: Date } }
        }) => {
          const gte = where.transactionDate?.gte
          const lte = where.transactionDate?.lte
          const total = cogRows
            .filter((r) => (gte ? r.transactionDate >= gte : true))
            .filter((r) => (lte ? r.transactionDate <= lte : true))
            .reduce((s, r) => s + r.extendedPrice, 0)
          return { _sum: { extendedPrice: total } }
        },
      ),
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { transactionDate?: { gte?: Date; lte?: Date } }
        }) => {
          const gte = where.transactionDate?.gte
          const lte = where.transactionDate?.lte
          return cogRows
            .filter((r) => (gte ? r.transactionDate >= gte : true))
            .filter((r) => (lte ? r.transactionDate <= lte : true))
        },
      ),
    },
    rebate: {
      findMany: vi.fn(async () => rebateRows),
    },
    alert: {
      findMany: vi.fn(async () => alertRows),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))

import { getDashboardKPISummary } from "@/lib/actions/dashboard/kpi"

function mkContract(overrides: Partial<ContractRow> = {}): ContractRow {
  return {
    status: "active",
    totalValue: 100_000,
    expirationDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    marketShareCommitment: null,
    currentMarketShare: null,
    ...overrides,
  }
}

function mkAlert(overrides: Partial<AlertRow> = {}): AlertRow {
  return {
    id: "a-1",
    status: "new_alert",
    severity: "medium",
    alertType: "off_contract",
    metadata: {},
    createdAt: new Date(),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  contractRows = []
  cogRows = []
  alertRows = []
  rebateRows = []
})

describe("getDashboardKPISummary", () => {
  it("returns the full composite payload shape", async () => {
    const result = await getDashboardKPISummary()

    expect(result).toHaveProperty("totalContractValue")
    expect(result).toHaveProperty("totalSpendYTD")
    expect(result).toHaveProperty("spendProgress")
    expect(result).toHaveProperty("totalRebatesEarnedYTD")
    expect(result).toHaveProperty("totalRebatesCollectedYTD")
    expect(result).toHaveProperty("rebateCollectionRateYTD")
    expect(result).toHaveProperty("rebateCollectionRateLifetime")
    expect(result).toHaveProperty("rebateYieldYTD")
    expect(result).toHaveProperty("totalRebatesEarnedLifetime")
    expect(result).toHaveProperty("totalRebatesCollectedLifetime")
    expect(result).toHaveProperty("activeContractsCount")
    expect(result).toHaveProperty("expiringContractsCount")
    expect(result).toHaveProperty("pendingAlerts")

    expect(result).toHaveProperty("spendProjection")
    expect(result.spendProjection).toHaveProperty("projectedAnnualSpend")
    expect(result.spendProjection).toHaveProperty("trailing3MonthAvg")
    expect(result.spendProjection).toHaveProperty("trend")
    expect(result).toHaveProperty("alertSummary")
    expect(result.alertSummary).toHaveProperty("totalUnresolved")
    expect(result).toHaveProperty("topAlerts")
    expect(Array.isArray(result.topAlerts)).toBe(true)
  })

  it("sums totalContractValue across the full portfolio — Charles R5.37", async () => {
    const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    contractRows = [
      mkContract({
        status: "active",
        totalValue: 100_000,
        expirationDate: farFuture,
      }),
      mkContract({
        status: "active",
        totalValue: 250_000,
        expirationDate: farFuture,
      }),
      mkContract({
        status: "draft",
        totalValue: 500_000,
        expirationDate: null,
      }),
      mkContract({
        status: "pending",
        totalValue: 75_000,
        expirationDate: null,
      }),
    ]
    const result = await getDashboardKPISummary()
    expect(result.totalContractValue).toBe(925_000)
    expect(result.activeContractsCount).toBe(2)
  })

  it("headline rebates are YTD earned from the Rebate table; lifetime is carried separately", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-07-15T12:00:00Z"))
    try {
      contractRows = [mkContract({ status: "draft", totalValue: 0 })]
      rebateRows = [
        {
          payPeriodEnd: new Date("2025-12-31T00:00:00"),
          rebateEarned: 200_000,
          collectionDate: new Date("2025-12-20T00:00:00"),
          rebateCollected: 150_000,
        },
        {
          payPeriodEnd: new Date("2026-03-31T00:00:00"),
          rebateEarned: 71_603.49,
          collectionDate: new Date("2026-05-01T00:00:00"),
          rebateCollected: 51_198,
        },
        {
          payPeriodEnd: new Date("2026-09-30T00:00:00"),
          rebateEarned: 999_999,
          collectionDate: null,
          rebateCollected: 0,
        },
      ]
      const result = await getDashboardKPISummary()
      expect(result.totalRebatesEarnedYTD).toBe(71_603.49)
      expect(result.rebateYieldYTD.rebateEarned).toBe(result.totalRebatesEarnedYTD)
      expect(result.totalRebatesCollectedYTD).toBe(51_198)
      expect(result.rebateCollectionRateYTD).toBeCloseTo(51_198 / 71_603.49, 4)
      expect(result.totalRebatesEarnedLifetime).toBe(271_603.49)
      expect(result.totalRebatesCollectedLifetime).toBe(201_198)
    } finally {
      vi.useRealTimers()
    }
  })

  it("collection rate numerator and denominator share the YTD scope", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-07-15T12:00:00Z"))
    try {
      rebateRows = [
        {
          payPeriodEnd: new Date("2025-06-30T00:00:00"),
          rebateEarned: 3_000_000,
          collectionDate: new Date("2025-08-01T00:00:00"),
          rebateCollected: 900_000,
        },
        {
          payPeriodEnd: new Date("2026-03-31T00:00:00"),
          rebateEarned: 800_000,
          collectionDate: new Date("2026-04-15T00:00:00"),
          rebateCollected: 64_000,
        },
      ]
      const result = await getDashboardKPISummary()
      expect(result.rebateCollectionRateYTD).toBeCloseTo(64_000 / 800_000, 6)
      expect(result.rebateCollectionRateYTD).not.toBeCloseTo(
        964_000 / 3_800_000,
        3,
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("a prior-year rebate collected this year raises cash received, never the collection rate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"))
    try {
      rebateRows = [
        {
          payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
          rebateEarned: 287_408.25,
          collectionDate: new Date("2026-06-15T00:00:00Z"),
          rebateCollected: 287_408.25,
        },
        {
          payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
          rebateEarned: 33_652.03,
          collectionDate: new Date("2026-05-01T00:00:00Z"),
          rebateCollected: 23_013.26,
        },
      ]
      const result = await getDashboardKPISummary()
      expect(result.totalRebatesEarnedYTD).toBe(33_652.03)
      expect(result.totalRebatesCollectedYTD).toBeCloseTo(310_421.51, 2)
      expect(result.rebateYieldYTD.rebateEarned).toBe(result.totalRebatesEarnedYTD)
      expect(result.rebateCollectionRateYTD).toBeCloseTo(23_013.26 / 33_652.03, 9)
      expect(result.rebateCollectionRateYTD).toBeLessThan(1)
      expect(result.totalRebatesCollectedOnEarnedLifetime).toBeCloseTo(310_421.51, 2)
      expect(result.rebateCollectionRateLifetime).toBeCloseTo(310_421.51 / 321_060.28, 9)
      expect(result.rebateCollectionRateLifetime).toBeLessThan(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("scopes the rebate ledger to the caller's facility and its contracts", async () => {
    await getDashboardKPISummary()
    const { prisma } = await import("@/lib/db")
    const findMany = vi.mocked(prisma.rebate.findMany)
    const where = findMany.mock.calls[0]?.[0]?.where
    expect(where?.facilityId).toBe("fac-1")
    expect(where?.contract).toEqual({
      OR: [
        { facilityId: "fac-1" },
        { contractFacilities: { some: { facilityId: "fac-1" } } },
      ],
    })
  })

  it("pendingAlerts = count of unresolved alerts (new_alert + read); resolved/dismissed excluded", async () => {
    alertRows = [
      mkAlert({ id: "p-1", status: "new_alert", alertType: "off_contract" }),
      mkAlert({ id: "p-2", status: "read", alertType: "expiring_contract" }),
      mkAlert({ id: "p-3", status: "resolved", alertType: "rebate_due" }),
      mkAlert({ id: "p-4", status: "dismissed", alertType: "payment_due" }),
    ]
    const result = await getDashboardKPISummary()
    expect(result.pendingAlerts).toBe(2)
    expect(result.pendingAlerts).toBe(result.alertSummary.totalUnresolved)
  })

  it("pendingAlerts is 0 (All clear) when no alerts are unresolved", async () => {
    alertRows = [mkAlert({ id: "r-1", status: "resolved" })]
    const result = await getDashboardKPISummary()
    expect(result.pendingAlerts).toBe(0)
  })

  it("summarizes alerts (unresolved-only, split by severity + by type)", async () => {
    alertRows = [
      mkAlert({
        id: "a-1",
        status: "new_alert",
        severity: "high",
        alertType: "off_contract",
      }),
      mkAlert({
        id: "a-2",
        status: "read",
        severity: "medium",
        alertType: "expiring_contract",
      }),
      mkAlert({
        id: "a-3",
        status: "resolved",
        severity: "high",
        alertType: "off_contract",
      }),
      mkAlert({
        id: "a-4",
        status: "dismissed",
        severity: "low",
        alertType: "rebate_due",
      }),
    ]
    const result = await getDashboardKPISummary()
    expect(result.alertSummary.totalUnresolved).toBe(2)
    expect(result.alertSummary.highPriority).toBe(1)
    expect(result.alertSummary.mediumPriority).toBe(1)
    expect(result.alertSummary.lowPriority).toBe(0)
    expect(result.alertSummary.byType).toEqual({
      off_contract: 1,
      expiring_contract: 1,
    })
  })

  it("ranks top 5 alerts by priority — excludes resolved/dismissed", async () => {
    const now = new Date()
    alertRows = [
      mkAlert({
        id: "a-high",
        severity: "high",
        alertType: "off_contract",
        metadata: { total_amount: 200_000 },
        createdAt: now,
      }),
      mkAlert({
        id: "a-med",
        severity: "medium",
        alertType: "rebate_due",
        metadata: { amount: 5_000 },
        createdAt: now,
      }),
      mkAlert({
        id: "a-low",
        severity: "low",
        alertType: "tier_threshold",
        metadata: { amount_needed: 100 },
        createdAt: now,
      }),
      mkAlert({
        id: "a-resolved",
        severity: "high",
        alertType: "off_contract",
        status: "resolved",
      }),
    ]
    const result = await getDashboardKPISummary()
    expect(result.topAlerts.map((a) => a.id)).toEqual([
      "a-high",
      "a-med",
      "a-low",
    ])
    expect(result.topAlerts[0].dollarImpact).toBe(200_000)
  })

  it("limits topAlerts to 5 entries", async () => {
    alertRows = Array.from({ length: 10 }, (_, i) =>
      mkAlert({
        id: `a-${i}`,
        severity: "high",
        alertType: "off_contract",
      }),
    )
    const result = await getDashboardKPISummary()
    expect(result.topAlerts).toHaveLength(5)
  })

  it("computes a spend projection from historical cog records", async () => {
    const now = new Date()
    const mkMonth = (offset: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 15))
    cogRows = [
      { transactionDate: mkMonth(6), extendedPrice: 1000 },
      { transactionDate: mkMonth(5), extendedPrice: 1000 },
      { transactionDate: mkMonth(4), extendedPrice: 1000 },
      { transactionDate: mkMonth(3), extendedPrice: 2000 },
      { transactionDate: mkMonth(2), extendedPrice: 2000 },
      { transactionDate: mkMonth(1), extendedPrice: 2000 },
    ]
    const result = await getDashboardKPISummary()
    expect(result.spendProjection.trailing3MonthAvg).toBe(2000)
    expect(result.spendProjection.trend).toBe("UP")
  })
})
