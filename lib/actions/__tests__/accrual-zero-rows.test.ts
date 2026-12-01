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

import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"

beforeEach(() => {
  vi.clearAllMocks()
  rebateDeleteManyMock.mockResolvedValue({ count: 0 })
  rebateCreateManyMock.mockResolvedValue({ count: 0 })
})

function annualContract(spendMin: number) {
  return {
    id: "c-1",
    vendorId: "v-1",
    facilityId: "fac-1",
    contractType: "usage",
    effectiveDate: new Date("2024-01-01T00:00:00Z"),
    expirationDate: new Date("2025-12-31T00:00:00Z"),
    terms: [
      {
        id: "term-a",
        termType: "spend_rebate",
        rebateMethod: "cumulative" as const,
        evaluationPeriod: "annual",
        effectiveStart: new Date("2024-01-01T00:00:00Z"),
        effectiveEnd: new Date("2025-12-31T00:00:00Z"),
        tiers: [
          {
            tierNumber: 1,
            tierName: null,
            spendMin,
            spendMax: null,
            rebateValue: 0.02,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ],
  }
}

function insertedRows(): Array<{ rebateEarned: number; notes: string }> {
  const calls = rebateCreateManyMock.mock.calls
  return calls.flatMap(
    (c) => (c[0] as { data: Array<{ rebateEarned: number; notes: string }> }).data,
  )
}

describe("period-eval writer skips zero-dollar windows", () => {
  it("writes no row for a completed window whose spend never reached tier 1", async () => {
    contractFindUniqueMock.mockResolvedValue(annualContract(5_000_000))
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2024-05-10T00:00:00Z"), extendedPrice: 3_716_979.42 },
    ])
    await recomputeAccrualForContract("c-1")
    expect(insertedRows()).toEqual([])
  })

  it("still writes the window once it earns", async () => {
    contractFindUniqueMock.mockResolvedValue(annualContract(0))
    cogFindManyMock.mockResolvedValue([
      { transactionDate: new Date("2024-05-10T00:00:00Z"), extendedPrice: 100_000 },
    ])
    await recomputeAccrualForContract("c-1")
    const rows = insertedRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.rebateEarned).toBeCloseTo(2000, 2)
    expect(rows[0]!.notes).toMatch(/tier 1 @ 2%/)
  })
})
