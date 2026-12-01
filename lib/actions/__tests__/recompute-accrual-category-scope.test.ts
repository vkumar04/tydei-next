import { describe, it, expect, vi, beforeEach } from "vitest"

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
      findUniqueOrThrow: contractFindUniqueMock,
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

import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"

beforeEach(() => {
  vi.clearAllMocks()
  rebateDeleteManyMock.mockResolvedValue({ count: 0 })
  rebateCreateManyMock.mockResolvedValue({ count: 0 })
})

describe("recomputeAccrualForContract — category-scoped term (Charles W1.U-A)", () => {
  it("earns only on the term's scoped categories, not all vendor spend", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      paymentCadence: "monthly",
      terms: [
        {
          id: "term-a",
          appliesTo: "specific_category",
          categories: ["Cat A"],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2026-12-31T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 5000,
              spendMax: null,
              rebateValue: 3,
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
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
    ])

    await recomputeAccrualForContract("c-1")

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    const findArgs = cogFindManyMock.mock.calls[0][0] as {
      where: {
        category?: { in: string[] }
        [k: string]: unknown
      }
    }
    expect(findArgs.where.category).toEqual({ in: ["Cat A"] })

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{
        rebateEarned: number
        payPeriodEnd: Date
        notes: string
      }>
    }
    expect(args.data).toHaveLength(1)
    const may = args.data[0]
    expect(may.payPeriodEnd.toISOString().slice(0, 7)).toBe("2025-05")

    expect(may.rebateEarned).toBeCloseTo(300, 2)
    expect(may.rebateEarned).not.toBeCloseTo(900, 2)
  })

  it("two terms with DIFFERENT category scopes earn on disjoint slices", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      paymentCadence: "monthly",
      terms: [
        {
          id: "term-a",
          appliesTo: "specific_category",
          categories: ["Cat A"],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2026-12-31T00:00:00Z"),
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
        {
          id: "term-b",
          appliesTo: "specific_category",
          categories: ["Cat B"],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2026-12-31T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              rebateValue: 5,
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-01T00:00:00Z"),
        extendedPrice: 10000,
        category: "Cat A",
      },
      {
        transactionDate: new Date("2025-05-02T00:00:00Z"),
        extendedPrice: 10000,
        category: "Cat B",
      },
      {
        transactionDate: new Date("2025-05-03T00:00:00Z"),
        extendedPrice: 10000,
        category: "Cat C",
      },
    ])

    await recomputeAccrualForContract("c-1")

    const findArgs = cogFindManyMock.mock.calls[0][0] as {
      where: { category?: { in: string[] } }
    }
    expect(findArgs.where.category?.in).toEqual(
      expect.arrayContaining(["Cat A", "Cat B"]),
    )

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; notes: string; termId: string | null }>
    }
    expect(args.data).toHaveLength(2)
    expect(args.data.find((r) => r.termId === "term-a")!.rebateEarned).toBeCloseTo(300, 2)
    expect(args.data.find((r) => r.termId === "term-b")!.rebateEarned).toBeCloseTo(500, 2)
    expect(args.data.reduce((s, r) => s + r.rebateEarned, 0)).toBeCloseTo(800, 2)
  })

  it("all-products term ignores categories + sees full vendor spend", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      paymentCadence: "monthly",
      terms: [
        {
          id: "term-a",
          appliesTo: "all_products",
          categories: [],
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2026-12-31T00:00:00Z"),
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
    })

    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-01T00:00:00Z"),
        extendedPrice: 10000,
        category: "Cat A",
      },
      {
        transactionDate: new Date("2025-05-02T00:00:00Z"),
        extendedPrice: 10000,
        category: "Cat B",
      },
    ])

    await recomputeAccrualForContract("c-1")

    const findArgs = cogFindManyMock.mock.calls[0][0] as {
      where: { category?: { in: string[] } }
    }
    expect(findArgs.where.category).toBeUndefined()

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number }>
    }
    expect(args.data[0].rebateEarned).toBeCloseTo(600, 2)
  })
})
