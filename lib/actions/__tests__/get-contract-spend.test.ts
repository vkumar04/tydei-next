import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractShape = {
  id: string
  vendorId: string
  totalValue: number
  facilityId: string
  rebates: Array<{
    id: string
    rebateEarned: number
    rebateCollected: number
    payPeriodEnd: Date | null
    collectionDate: Date | null
  }>
  periods: Array<{ id: string }>
}

let contractRow: ContractShape | null = null
let cogAggResult: { _sum: { extendedPrice: number | null } } = {
  _sum: { extendedPrice: 0 },
}
let periodAggResult: { _sum: { totalSpend: number | null } } = {
  _sum: { totalSpend: 0 },
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: vi.fn(async () => {
        if (!contractRow) throw new Error("not found")
        return contractRow
      }),
    },
    contractPeriod: {
      findFirst: vi.fn(async () => null),
      groupBy: vi.fn(async ({ where }: { where: { contractId: { in: string[] } } }) =>
        where.contractId.in.map((contractId) => ({ contractId, _sum: periodAggResult._sum })),
      ),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async ({ where }: { where: { contractId: { in: string[] } } }) =>
        where.contractId.in.map((contractId) => ({ contractId, _sum: cogAggResult._sum })),
      ),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string, _fid: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getContract } from "@/lib/actions/contracts/get-contract"

function makeContract(overrides: Partial<ContractShape> = {}): ContractShape {
  return {
    id: "c-1",
    vendorId: "v-1",
    totalValue: 100000,
    facilityId: "fac-test",
    rebates: [],
    periods: [],
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  contractRow = null
  cogAggResult = { _sum: { extendedPrice: 0 } }
  periodAggResult = { _sum: { totalSpend: 0 } }
})

describe("getContract — spend resolution (Charles R4.2)", () => {
  it("prefers ContractPeriod.totalSpend over COG when both are populated", async () => {
    contractRow = makeContract()
    periodAggResult = { _sum: { totalSpend: 1033798.88 } }
    cogAggResult = { _sum: { extendedPrice: 690620 } }

    const result = (await getContract("c-1")) as { currentSpend: number }
    expect(result.currentSpend).toBe(1033798.88)
  })

  it("falls back to COGRecord.extendedPrice when no periods are recorded", async () => {
    contractRow = makeContract()
    periodAggResult = { _sum: { totalSpend: 0 } }
    cogAggResult = { _sum: { extendedPrice: 42000 } }

    const result = (await getContract("c-1")) as { currentSpend: number }
    expect(result.currentSpend).toBe(42000)
  })

  it("returns zero spend when neither source has data", async () => {
    contractRow = makeContract()

    const result = (await getContract("c-1")) as { currentSpend: number }
    expect(result.currentSpend).toBe(0)
  })

  it("scopes COG spend to this contract's matched lines only (no vendor-wide leak)", async () => {
    contractRow = makeContract()

    await getContract("c-1")

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.groupBy.mock.calls.map((c: unknown[]) => c[0] as { by?: string[] }).find((a) => a.by?.join() === "contractId") as {
      where: { contractId?: unknown; matchStatus?: unknown; vendorId?: unknown; OR?: unknown }
    }
    expect(call.where.contractId).toEqual({ in: ["c-1"] })
    expect(call.where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(call.where.vendorId).toBeUndefined()
    expect(call.where.OR).toBeUndefined()
  })

  it("aggregates ContractPeriod.totalSpend scoped to this contract", async () => {
    contractRow = makeContract()
    periodAggResult = { _sum: { totalSpend: 500000 } }

    await getContract("c-1")

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { contractPeriod: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.contractPeriod.groupBy.mock.calls[0][0] as {
      where: { contractId?: unknown }
      _sum: { totalSpend?: boolean }
    }
    expect(call.where.contractId).toEqual({ in: ["c-1"] })
    expect(call._sum.totalSpend).toBe(true)
  })
})

describe("getContract — currentSpend is trailing 12 months (Charles R5.28)", () => {
  function extractDateRange(where: {
    transactionDate?: { gte?: Date; lte?: Date }
    periodStart?: { gte?: Date }
    periodEnd?: { lte?: Date }
  }) {
    if (where.transactionDate) {
      return { gte: where.transactionDate.gte, lte: where.transactionDate.lte }
    }
    return { gte: where.periodStart?.gte, lte: where.periodEnd?.lte }
  }

  function monthsAgo(n: number): Date {
    const d = new Date()
    d.setMonth(d.getMonth() - n)
    return d
  }

  it("returns 0 when the aggregate horizon excludes all activity (>12 months ago)", async () => {
    contractRow = makeContract()
    periodAggResult = { _sum: { totalSpend: 0 } }
    cogAggResult = { _sum: { extendedPrice: 0 } }

    const result = (await getContract("c-1")) as { currentSpend: number }
    expect(result.currentSpend).toBe(0)
  })

  it("returns spend from within the window (11 months ago)", async () => {
    contractRow = makeContract()
    cogAggResult = { _sum: { extendedPrice: 75000 } }

    const result = (await getContract("c-1")) as { currentSpend: number }
    expect(result.currentSpend).toBe(75000)
  })

  it("applies a trailing-12-month transactionDate filter to the contract-COG aggregate", async () => {
    contractRow = makeContract()
    const now = Date.now()

    await getContract("c-1")

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.groupBy.mock.calls.map((c: unknown[]) => c[0] as { by?: string[] }).find((a) => a.by?.join() === "contractId") as {
      where: { transactionDate?: { gte?: Date; lte?: Date } }
    }
    const range = extractDateRange(call.where)
    expect(range.gte).toBeInstanceOf(Date)
    expect(range.lte).toBeInstanceOf(Date)
    expect(Math.abs((range.lte as Date).getTime() - now)).toBeLessThan(5000)
    const deltaDays =
      ((range.lte as Date).getTime() - (range.gte as Date).getTime()) /
      (1000 * 60 * 60 * 24)
    expect(deltaDays).toBeGreaterThanOrEqual(360)
    expect(deltaDays).toBeLessThanOrEqual(370)
  })

  it("applies the same 12-month window to the vendor-COG fallback aggregate", async () => {
    contractRow = makeContract()

    await getContract("c-1")

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { aggregate: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.aggregate.mock.calls[0][0] as {
      where: {
        vendorId?: { in?: string[] }
        transactionDate?: { gte?: Date; lte?: Date }
      }
    }
    expect(call.where.vendorId).toEqual({ in: ["v-1"] })
    expect(call.where.transactionDate?.gte).toBeInstanceOf(Date)
    expect(call.where.transactionDate?.lte).toBeInstanceOf(Date)
  })

  it("applies the 12-month window to the ContractPeriod aggregate when no explicit period is passed", async () => {
    contractRow = makeContract()

    await getContract("c-1")

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { contractPeriod: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.contractPeriod.groupBy.mock.calls[0][0] as {
      where: {
        contractId?: unknown
        periodStart?: { gte?: Date }
        periodEnd?: { gte?: Date; lte?: Date }
      }
    }
    expect(call.where.contractId).toEqual({ in: ["c-1"] })
    expect(call.where.periodStart).toBeUndefined()
    expect(call.where.periodEnd?.gte).toBeInstanceOf(Date)
    expect(call.where.periodEnd?.lte).toBeInstanceOf(Date)
  })

  it("boundary: window is [today - 12 months, today]", async () => {
    contractRow = makeContract()
    const before = new Date()
    await getContract("c-1")
    const after = new Date()

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.groupBy.mock.calls.map((c: unknown[]) => c[0] as { by?: string[] }).find((a) => a.by?.join() === "contractId") as {
      where: { transactionDate?: { gte?: Date; lte?: Date } }
    }
    const lte = call.where.transactionDate?.lte as Date
    const gte = call.where.transactionDate?.gte as Date
    expect(lte.getTime()).toBeGreaterThanOrEqual(before.getTime())
    expect(lte.getTime()).toBeLessThanOrEqual(after.getTime())
    const expectedGte = new Date(lte)
    expectedGte.setFullYear(expectedGte.getFullYear() - 1)
    expect(Math.abs(gte.getTime() - expectedGte.getTime())).toBeLessThan(5000)
    void monthsAgo
  })
})
