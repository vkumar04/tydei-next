import { describe, it, expect, vi, beforeEach } from "vitest"
import { buildMonthlyAccruals } from "@/lib/contracts/accrual"

describe("accrual timeline cumulative column", () => {
  it("carries cumulative forward through zero-spend months", () => {
    const series = [
      { month: "2025-01", spend: 100 },
      { month: "2025-02", spend: 0 },
      { month: "2025-03", spend: 50 },
    ]
    const tiers = [
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 5 },
    ]
    const rows = buildMonthlyAccruals(series, tiers, "cumulative", "monthly")
    expect(rows.map((r) => r.cumulativeSpend)).toEqual([100, 100, 150])
  })

  it("first month's cumulative equals its spend", () => {
    const series = [{ month: "2025-01", spend: 200 }]
    const tiers = [
      { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 3 },
    ]
    const rows = buildMonthlyAccruals(series, tiers, "cumulative", "monthly")
    expect(rows[0].cumulativeSpend).toBe(200)
  })
})

const { cogFindManyMock, contractFindUniqueOrThrowMock } = vi.hoisted(() => ({
  cogFindManyMock: vi.fn(),
  contractFindUniqueOrThrowMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirstOrThrow: contractFindUniqueOrThrowMock,
    },
    cOGRecord: {
      findMany: cogFindManyMock,
    },
    rebate: {
      findMany: async () => [],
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

type TimelineRow = {
  month: string
  spend: number
  cumulativeSpend: number
  accruedAmount: number
  isPeriodSubtotal?: boolean
}

type TimelineResult = {
  rows: TimelineRow[]
}

const EFFECTIVE = new Date("2025-01-01T00:00:00Z")
const EXPIRATION = new Date("2025-03-31T00:00:00Z")

const COG_ROWS = [
  {
    transactionDate: new Date("2025-01-15T00:00:00Z"),
    extendedPrice: 100,
    category: "Cat A",
  },
  {
    transactionDate: new Date("2025-03-15T00:00:00Z"),
    extendedPrice: 50,
    category: "Cat A",
  },
]

beforeEach(() => {
  vi.clearAllMocks()
})

function seedContract(evaluationPeriod: string) {
  contractFindUniqueOrThrowMock.mockResolvedValue({
    id: "c-1",
    vendorId: "v-1",
    facilityId: "fac-1",
    contractType: "usage",
    effectiveDate: EFFECTIVE,
    expirationDate: EXPIRATION,
    paymentCadence: "monthly",
    terms: [
      {
        id: "term-1",
        appliesTo: "all_products",
        categories: [],
        rebateMethod: "cumulative" as const,
        evaluationPeriod,
        effectiveStart: EFFECTIVE,
        effectiveEnd: EXPIRATION,
        tiers: [
          {
            tierNumber: 1,
            tierName: null,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.05,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ],
  })
  cogFindManyMock.mockResolvedValue(COG_ROWS)
}

describe("getAccrualTimeline cumulative column", () => {
  it("annual eval: keeps monthly rows and appends a 2025 subtotal row", async () => {
    seedContract("annual")
    const result = (await getAccrualTimeline("c-1")) as TimelineResult
    expect(result.rows.map((r) => r.month)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
      "2025",
    ])
    expect(result.rows.map((r) => Boolean(r.isPeriodSubtotal))).toEqual([
      false,
      false,
      false,
      true,
    ])
    const subtotal = result.rows[3]
    expect(subtotal.spend).toBe(150)
    expect(subtotal.cumulativeSpend).toBe(150)
    expect(result.rows.slice(0, 3).map((r) => r.spend)).toEqual([100, 0, 50])
  })

  it("monthly eval: cumulative resets every month (matches tier math)", async () => {
    seedContract("monthly")
    const result = (await getAccrualTimeline("c-1")) as TimelineResult
    expect(result.rows.map((r) => r.spend)).toEqual([100, 0, 50])
    expect(result.rows.map((r) => r.cumulativeSpend)).toEqual([100, 0, 50])
  })

  it("quarterly eval: keeps monthly rows and appends a 2025-Q1 subtotal row", async () => {
    seedContract("quarterly")
    const result = (await getAccrualTimeline("c-1")) as TimelineResult
    expect(result.rows.map((r) => r.month)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
      "2025-Q1",
    ])
    const subtotal = result.rows[3]
    expect(subtotal.isPeriodSubtotal).toBe(true)
    expect(subtotal.spend).toBe(150)
    expect(subtotal.cumulativeSpend).toBe(150)
  })
})
