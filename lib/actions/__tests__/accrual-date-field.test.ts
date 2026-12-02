import { describe, it, expect, vi, beforeEach } from "vitest"

type CogMockArgs = {
  where: {
    facilityId: string
    vendorId: string
    transactionDate?: { gte: Date; lte: Date }
    createdAt?: { gte: Date; lte: Date }
  }
  select: Record<string, boolean>
}

const {
  cogFindManyMock,
  rebateDeleteManyMock,
  rebateCreateManyMock,
  contractFindUniqueMock,
} = vi.hoisted(() => ({
  cogFindManyMock: vi.fn(),
  rebateDeleteManyMock: vi.fn(),
  rebateCreateManyMock: vi.fn(),
  contractFindUniqueMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    contract: {
      findFirstOrThrow: contractFindUniqueMock,
      findUnique: contractFindUniqueMock,
    },
    cOGRecord: {
      findMany: cogFindManyMock,
    },
    rebate: {
      deleteMany: rebateDeleteManyMock,
      createMany: rebateCreateManyMock,
      aggregate: vi.fn().mockResolvedValue({ _sum: { rebateEarned: 0 } }),
      findMany: vi.fn().mockResolvedValue([]),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"

const contractShape = {
  id: "c-1",
  vendorId: "v-1",
  facilityId: "fac-1",
  contractType: "usage",
  effectiveDate: new Date("2025-04-01T00:00:00Z"),
  expirationDate: new Date("2027-04-01T00:00:00Z"),
  terms: [
    {
      id: "term-1",
      rebateMethod: "cumulative" as const,
      evaluationPeriod: "monthly",
      tiers: [
        {
          tierNumber: 1,
          tierName: null,
          spendMin: 0,
          spendMax: null,
          rebateValue: 3,
        },
      ],
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  contractFindUniqueMock.mockResolvedValue(contractShape)
  rebateDeleteManyMock.mockResolvedValue({ count: 0 })
  rebateCreateManyMock.mockResolvedValue({ count: 0 })
})

describe("getAccrualTimeline — bucket by transactionDate, not createdAt", () => {
  it("queries COGRecord by transactionDate (R5.12)", async () => {
    cogFindManyMock.mockResolvedValue([])

    await getAccrualTimeline("c-1")

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    const args = cogFindManyMock.mock.calls[0][0] as CogMockArgs
    expect(args.where.transactionDate).toBeDefined()
    expect(args.where.createdAt).toBeUndefined()
    expect(args.select.transactionDate).toBe(true)
    expect(args.select.createdAt).toBeUndefined()
  })

  it("keys monthly buckets by transactionDate (spend spreads across months)", async () => {
    const seedDate = new Date("2026-04-18T20:23:49Z")
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-10T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 100,
      },
      {
        transactionDate: new Date("2025-06-15T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 200,
      },
      {
        transactionDate: new Date("2025-07-20T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 300,
      },
    ])

    const result = await getAccrualTimeline("c-1")

    const may = result.rows.find((r) => r.month === "2025-05")
    const jun = result.rows.find((r) => r.month === "2025-06")
    const jul = result.rows.find((r) => r.month === "2025-07")
    expect(may?.spend).toBe(100)
    expect(jun?.spend).toBe(200)
    expect(jul?.spend).toBe(300)
    const apr2026 = result.rows.find((r) => r.month === "2026-04")
    expect(apr2026?.spend ?? 0).toBe(0)
  })
})

describe("recomputeAccrualForContract — bucket by transactionDate (R5.10)", () => {
  it("queries COGRecord by transactionDate", async () => {
    cogFindManyMock.mockResolvedValue([])

    await recomputeAccrualForContract("c-1")

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    const args = cogFindManyMock.mock.calls[0][0] as CogMockArgs
    expect(args.where.transactionDate).toBeDefined()
    expect(args.where.createdAt).toBeUndefined()
  })

  it("generates Rebate rows with payPeriodEnd derived from transactionDate months", async () => {
    const seedDate = new Date("2026-04-18T20:23:49Z")
    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-10T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 10000,
      },
      {
        transactionDate: new Date("2025-06-15T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 20000,
      },
      {
        transactionDate: new Date("2025-07-20T00:00:00Z"),
        createdAt: seedDate,
        extendedPrice: 30000,
      },
    ])

    await recomputeAccrualForContract("c-1")

    expect(rebateCreateManyMock).toHaveBeenCalledTimes(1)
    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{
        rebateEarned: number
        payPeriodStart: Date
        payPeriodEnd: Date
      }>
    }
    const months = args.data.map((r) =>
      r.payPeriodEnd.toISOString().slice(0, 7),
    )
    expect(months).toContain("2025-05")
    expect(months).toContain("2025-06")
    expect(months).toContain("2025-07")
    expect(months).not.toContain("2026-04")
  })
})
