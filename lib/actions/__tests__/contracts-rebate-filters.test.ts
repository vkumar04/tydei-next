import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

type ContractWithRebates = {
  id: string
  vendorId?: string
  rebates: Array<{
    rebateEarned: number
    rebateCollected: number
    payPeriodEnd: Date | null
    collectionDate: Date | null
  }>
}

let contractRows: ContractWithRebates[] = []

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => contractRows),
      count: vi.fn(async () => contractRows.length),
    },
    contractPeriod: {
      groupBy: vi.fn(async () => []),
    },
    cOGRecord: {
      groupBy: vi.fn(async () => []),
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
  facilityScopeClause: vi.fn(() => ({})),
  contractsOwnedByFacility: vi.fn(() => ({})),
  contractOwnershipWhere: vi.fn((id: string) => ({ id })),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T>(v: T) => v,
}))

import { getContracts } from "@/lib/actions/contracts/list"

describe("getContracts — rebate earned/collected filters (R4.3/R4.4/R5.31)", () => {
  const FIXED_NOW = new Date("2026-06-15T12:00:00Z")

  beforeEach(() => {
    contractRows = []
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("earned sums every closed Rebate row (Lifetime, Charles iMessage 2026-04-20 N13)", async () => {
    const thisYear1 = new Date("2026-01-31")
    const thisYear2 = new Date("2026-05-31")
    const lastYear = new Date("2025-12-31")
    const future = new Date("2099-12-31")

    contractRows = [
      {
        id: "c1",
        rebates: [
          { rebateEarned: 1000, rebateCollected: 0, payPeriodEnd: thisYear1, collectionDate: null },
          { rebateEarned: 2500, rebateCollected: 0, payPeriodEnd: thisYear2, collectionDate: null },
          { rebateEarned: 4242, rebateCollected: 0, payPeriodEnd: lastYear, collectionDate: null },
          { rebateEarned: 9999, rebateCollected: 0, payPeriodEnd: future, collectionDate: null },
        ],
      },
    ]

    const result = await getContracts({ facilityId: "fac-test" })
    const c = result.contracts[0] as unknown as { rebateEarned: number; rebateCollected: number }
    expect(c.rebateEarned).toBe(7742)
    expect(c.rebateCollected).toBe(0)
  })

  it("counts prior-calendar-year rebate rows under Lifetime (Charles iMessage 2026-04-20 N13)", async () => {
    contractRows = [
      {
        id: "c-charles",
        rebates: [
          {
            rebateEarned: 672,
            rebateCollected: 0,
            payPeriodEnd: new Date("2025-09-30"),
            collectionDate: null,
          },
        ],
      },
    ]
    const result = await getContracts({ facilityId: "fac-test" })
    const c = result.contracts[0] as unknown as { rebateEarned: number }
    expect(c.rebateEarned).toBe(672)
  })

  it("collected sums ONLY Rebate rows where collectionDate is set (semantics unchanged)", async () => {
    const someDate = new Date("2026-03-15")
    const past = new Date("2026-01-31")

    contractRows = [
      {
        id: "c1",
        rebates: [
          { rebateEarned: 500, rebateCollected: 500, payPeriodEnd: past, collectionDate: someDate },
          { rebateEarned: 750, rebateCollected: 750, payPeriodEnd: past, collectionDate: null },
        ],
      },
    ]

    const result = await getContracts({ facilityId: "fac-test" })
    const c = result.contracts[0] as unknown as { rebateEarned: number; rebateCollected: number }
    expect(c.rebateCollected).toBe(500)
    expect(c.rebateEarned).toBe(1250)
  })

  it("handles contracts with no rebate rows", async () => {
    contractRows = [{ id: "c1", rebates: [] }]
    const result = await getContracts({ facilityId: "fac-test" })
    const c = result.contracts[0] as unknown as { rebateEarned: number; rebateCollected: number }
    expect(c.rebateEarned).toBe(0)
    expect(c.rebateCollected).toBe(0)
  })
})
