import { describe, it, expect, vi, beforeEach } from "vitest"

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
  accruedAmount: number
}

type TimelineResult = {
  rows: TimelineRow[]
}

const EFFECTIVE = new Date("2025-01-01T00:00:00Z")
const EXPIRATION = new Date("2026-12-31T00:00:00Z")

const COG_ROWS = [
  {
    transactionDate: new Date("2025-05-10T00:00:00Z"),
    extendedPrice: 10000,
    category: "Cat A",
  },
  {
    transactionDate: new Date("2025-05-11T00:00:00Z"),
    extendedPrice: 10000,
    category: "Cat B",
  },
  {
    transactionDate: new Date("2025-05-12T00:00:00Z"),
    extendedPrice: 10000,
    category: "Cat C",
  },
]

beforeEach(() => {
  vi.clearAllMocks()
})

describe("getAccrualTimeline — category-scoped term (Charles W1.U-A read path)", () => {
  it("earns only on the term's scoped categories, not all vendor spend", async () => {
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
          id: "term-a",
          appliesTo: "specific_category",
          categories: ["Cat A"],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: EFFECTIVE,
          effectiveEnd: EXPIRATION,
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 5000,
              spendMax: null,
              rebateValue: 0.03,
              rebateType: "percent_of_spend",
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue(COG_ROWS)

    const result = (await getAccrualTimeline("c-1")) as TimelineResult

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    const findArgs = cogFindManyMock.mock.calls[0][0] as {
      where: {
        category?: { in: string[] }
        vendorId?: { in: string[] }
        contractId?: string
        matchStatus?: { in: string[] }
        facilityId?: string
        OR?: unknown
      }
    }
    expect(findArgs.where.category).toEqual({ in: ["Cat A"] })
    expect(findArgs.where.vendorId).toEqual({ in: ["v-1"] })
    expect(findArgs.where.OR).toEqual([{ contractId: null }, { contractId: "c-1" }])
    expect(findArgs.where.contractId).toBeUndefined()
    expect(findArgs.where.matchStatus).toBeUndefined()

    const may = result.rows.find((r) => r.month === "2025-05")
    expect(may, "expected a 2025-05 timeline row").toBeTruthy()
    if (!may) return

    expect(may.spend).toBeCloseTo(10000, 2)
    expect(may.accruedAmount).toBeCloseTo(300, 2)
    expect(may.accruedAmount).not.toBeCloseTo(900, 2)
  })

  it("all-products term sees the full vendor-wide spend ($30K × 3% = $900)", async () => {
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
          id: "term-a",
          appliesTo: "all_products",
          categories: [],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: EFFECTIVE,
          effectiveEnd: EXPIRATION,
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

    cogFindManyMock.mockResolvedValue(COG_ROWS)

    const result = (await getAccrualTimeline("c-1")) as TimelineResult

    const findArgs = cogFindManyMock.mock.calls[0][0] as {
      where: { category?: { in: string[] } }
    }
    expect(findArgs.where.category).toBeUndefined()

    const may = result.rows.find((r) => r.month === "2025-05")
    expect(may, "expected a 2025-05 timeline row").toBeTruthy()
    if (!may) return

    expect(may.spend).toBeCloseTo(30000, 2)
    expect(may.accruedAmount).toBeCloseTo(900, 2)
  })
})
