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

describe("recomputeAccrualForContract — iterates ALL terms (Charles R5.29)", () => {
  it("sums per-month accrual across two terms with different tier shapes", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      terms: [
        {
          id: "term-a",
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
              rebateValue: 2,
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-10T00:00:00Z"),
        extendedPrice: 10000,
      },
    ])

    await recomputeAccrualForContract("c-1")

    expect(rebateCreateManyMock).toHaveBeenCalledTimes(1)
    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{
        rebateEarned: number
        payPeriodEnd: Date
        notes: string
        termId: string | null
      }>
    }

    const may = args.data.filter(
      (r) => r.payPeriodEnd.toISOString().slice(0, 7) === "2025-05",
    )
    expect(may.map((r) => r.termId).sort()).toEqual(["term-a", "term-b"])
    expect(may.reduce((s, r) => s + r.rebateEarned, 0)).toBeCloseTo(500, 2)
    expect(may.find((r) => r.termId === "term-a")!.rebateEarned).toBeCloseTo(300, 2)
    expect(may.find((r) => r.termId === "term-b")!.rebateEarned).toBeCloseTo(200, 2)
    expect(may.find((r) => r.termId === "term-a")!.notes).toMatch(/tier 1 @ 3%/)
  })

  it("falls back to single-term note when only one term qualifies", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      terms: [
        {
          id: "term-a",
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
        transactionDate: new Date("2025-05-10T00:00:00Z"),
        extendedPrice: 10000,
      },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; notes: string }>
    }
    expect(args.data[0].rebateEarned).toBeCloseTo(300, 2)
    expect(args.data[0].notes).toMatch(/tier 1 @ 3%/)
    expect(args.data[0].notes).not.toMatch(/terms combined/)
  })

  it("honors per-term effective window when summing", async () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1",
      vendorId: "v-1",
      facilityId: "fac-1",
      contractType: "usage",
      effectiveDate: new Date("2025-01-01T00:00:00Z"),
      expirationDate: new Date("2026-12-31T00:00:00Z"),
      terms: [
        {
          id: "term-a",
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-01-01T00:00:00Z"),
          effectiveEnd: new Date("2025-12-31T00:00:00Z"),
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
          rebateMethod: "cumulative" as const,
          evaluationPeriod: "monthly",
          effectiveStart: new Date("2025-06-01T00:00:00Z"),
          effectiveEnd: new Date("2025-12-31T00:00:00Z"),
          tiers: [
            {
              tierNumber: 1,
              tierName: null,
              spendMin: 0,
              spendMax: null,
              rebateValue: 2,
            },
          ],
        },
      ],
    })

    cogFindManyMock.mockResolvedValue([
      {
        transactionDate: new Date("2025-05-10T00:00:00Z"),
        extendedPrice: 5000,
      },
      {
        transactionDate: new Date("2025-07-10T00:00:00Z"),
        extendedPrice: 10000,
      },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; payPeriodEnd: Date; termId: string | null }>
    }
    const inMonth = (m: string) =>
      args.data.filter((r) => r.payPeriodEnd.toISOString().slice(0, 7) === m)
    const may = inMonth("2025-05")
    const jul = inMonth("2025-07")

    expect(may.map((r) => r.termId)).toEqual(["term-a"])
    expect(may[0].rebateEarned).toBeCloseTo(150, 2)
    expect(jul.map((r) => r.termId).sort()).toEqual(["term-a", "term-b"])
    expect(jul.reduce((s, r) => s + r.rebateEarned, 0)).toBeCloseTo(500, 2)
  })
})

describe("recomputeAccrualForContract — cadence-aware bucketing (Charles W1.O)", () => {
  const baseContract = {
    id: "c-1",
    vendorId: "v-1",
    facilityId: "fac-1",
    contractType: "usage",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    expirationDate: new Date("2026-12-31T00:00:00Z"),
  }

  const flatTerm = () => ({
    id: "term-a",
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
  })

  it("monthly cadence emits one Rebate row per non-zero month", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      capitalLineItems: [{ paymentCadence: "monthly" }],
      terms: [flatTerm()],
    })
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2025-01-15T00:00:00Z"), extendedPrice: 10000 },
      { transactionDate: new Date("2025-02-15T00:00:00Z"), extendedPrice: 20000 },
      { transactionDate: new Date("2025-03-15T00:00:00Z"), extendedPrice: 30000 },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; payPeriodStart: Date; payPeriodEnd: Date }>
    }
    expect(args.data).toHaveLength(3)
    for (const row of args.data) {
      const spanDays =
        (row.payPeriodEnd.getTime() - row.payPeriodStart.getTime()) /
        (24 * 60 * 60 * 1000)
      expect(spanDays).toBeLessThan(35)
      expect(spanDays).toBeGreaterThan(27)
    }
  })

  it("quarterly cadence: three non-zero months in same quarter -> ONE row", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      capitalLineItems: [{ paymentCadence: "quarterly" }],
      terms: [flatTerm()],
    })
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2025-01-15T00:00:00Z"), extendedPrice: 10000 },
      { transactionDate: new Date("2025-02-15T00:00:00Z"), extendedPrice: 20000 },
      { transactionDate: new Date("2025-03-15T00:00:00Z"), extendedPrice: 30000 },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{
        rebateEarned: number
        payPeriodStart: Date
        payPeriodEnd: Date
        notes: string
      }>
    }
    expect(args.data).toHaveLength(1)
    const q1 = args.data[0]
    expect(q1.rebateEarned).toBeCloseTo(1800, 2)
    expect(q1.payPeriodStart.toISOString().slice(0, 10)).toBe("2025-01-01")
    expect(q1.payPeriodEnd.toISOString().slice(0, 10)).toBe("2025-03-31")
    expect(q1.notes).toMatch(/Q1 2025/)
    expect(q1.notes).toMatch(/\$60000\.00/)
  })

  it("quarterly cadence spanning 2 quarters -> 2 rows", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      capitalLineItems: [{ paymentCadence: "quarterly" }],
      terms: [flatTerm()],
    })
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2025-02-15T00:00:00Z"), extendedPrice: 10000 },
      { transactionDate: new Date("2025-05-15T00:00:00Z"), extendedPrice: 20000 },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; payPeriodStart: Date; notes: string }>
    }
    expect(args.data).toHaveLength(2)
    const q1 = args.data.find((r) => r.notes.includes("Q1 2025"))
    const q2 = args.data.find((r) => r.notes.includes("Q2 2025"))
    expect(q1).toBeDefined()
    expect(q2).toBeDefined()
    expect(q1!.rebateEarned).toBeCloseTo(300, 2)
    expect(q2!.rebateEarned).toBeCloseTo(600, 2)
  })

  it("annual cadence: 12 non-zero months -> ONE row per year", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      capitalLineItems: [{ paymentCadence: "annual" }],
      terms: [flatTerm()],
    })
    const cog: Array<{ transactionDate: Date; extendedPrice: number }> = []
    for (let m = 0; m < 12; m++) {
      cog.push({
        transactionDate: new Date(Date.UTC(2025, m, 15)),
        extendedPrice: 1000,
      })
    }
    cogFindManyMock.mockResolvedValue(cog)

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<{ rebateEarned: number; payPeriodStart: Date; payPeriodEnd: Date }>
    }
    expect(args.data).toHaveLength(1)
    const year = args.data[0]
    expect(year.rebateEarned).toBeCloseTo(360, 2)
    expect(year.payPeriodStart.toISOString().slice(0, 10)).toBe("2025-01-01")
    expect(year.payPeriodEnd.toISOString().slice(0, 10)).toBe("2025-12-31")
  })

  it("missing paymentCadence defaults to monthly", async () => {
    contractFindUniqueMock.mockResolvedValue({
      ...baseContract,
      terms: [
        {
          id: "term-a",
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
      { transactionDate: new Date("2025-01-15T00:00:00Z"), extendedPrice: 10000 },
      { transactionDate: new Date("2025-02-15T00:00:00Z"), extendedPrice: 20000 },
    ])

    await recomputeAccrualForContract("c-1")

    const args = rebateCreateManyMock.mock.calls[0][0] as {
      data: Array<unknown>
    }
    expect(args.data).toHaveLength(2)
  })
  it("bugs.rtfd 2026-06-13 #2: two annual terms accrue their final window when the contract ends ON a period boundary (sparse spend)", () => {
    contractFindUniqueMock.mockResolvedValue({
      id: "c-1", vendorId: "v-1", facilityId: "fac-1", contractType: "usage",
      effectiveDate: new Date("2024-01-01T00:00:00Z"),
      expirationDate: new Date("2024-12-31T00:00:00Z"),
      terms: [
        { id: "term-a", rebateMethod: "cumulative" as const, evaluationPeriod: "annual",
          appliesTo: "all_products", categories: [],
          effectiveStart: new Date("2024-01-01T00:00:00Z"), effectiveEnd: new Date("2024-12-31T00:00:00Z"),
          tiers: [{ tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 2 }] },
        { id: "term-b", rebateMethod: "cumulative" as const, evaluationPeriod: "annual",
          appliesTo: "all_products", categories: [],
          effectiveStart: new Date("2024-01-01T00:00:00Z"), effectiveEnd: new Date("2024-12-31T00:00:00Z"),
          tiers: [{ tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 3 }] },
      ],
    })
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2024-02-10T00:00:00Z"), extendedPrice: 100000 },
      { transactionDate: new Date("2024-06-10T00:00:00Z"), extendedPrice: 200000 },
      { transactionDate: new Date("2024-11-10T00:00:00Z"), extendedPrice: 150000 },
    ])

    return recomputeAccrualForContract("c-1").then(() => {
      const rows = rebateCreateManyMock.mock.calls.flatMap(
        (c) => (c[0] as { data: Array<{ rebateEarned: number }> }).data,
      )
      const total = rows.reduce((s, r) => s + r.rebateEarned, 0)
      expect(total).toBeCloseTo(22_500, 2)
    })
  })
})
