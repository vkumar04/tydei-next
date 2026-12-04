import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractShape = {
  id: string
  vendorId: string
  additionalVendorIds: string[]
  totalValue: number
  terms: Array<{ appliesTo: string; categories: string[] }>
  rebates: Array<{
    rebateEarned: number
    rebateCollected: number
    payPeriodEnd: Date | null
    collectionDate: Date | null
  }>
}

type GroupByPeriod = Array<{
  contractId: string
  _sum: { totalSpend: number | null }
}>
type GroupByCogContract = Array<{
  contractId: string | null
  _sum: { extendedPrice: number | null }
}>

let contractRows: ContractShape[] = []
let periodGroupBy: GroupByPeriod = []
let cogByContract: GroupByCogContract = []
let vendorSpend: Record<string, number> = {}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => contractRows),
      count: vi.fn(async () => contractRows.length),
    },
    contractPeriod: {
      groupBy: vi.fn(async () => periodGroupBy),
    },
    cOGRecord: {
      groupBy: vi.fn(async ({ by }: { by: string[] }) => {
        if (by.includes("contractId")) return cogByContract
        return []
      }),
      aggregate: vi.fn(async ({ where }: { where: { vendorId?: { in: string[] } } }) => ({
        _sum: {
          extendedPrice: (where.vendorId?.in ?? []).reduce((s, v) => s + (vendorSpend[v] ?? 0), 0),
        },
      })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getContracts } from "@/lib/actions/contracts/list"

function makeContract(overrides: Partial<ContractShape> = {}): ContractShape {
  return {
    id: "c-1",
    vendorId: "v-1",
    additionalVendorIds: [],
    totalValue: 100000,
    terms: [{ appliesTo: "all_products", categories: [] }],
    rebates: [],
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  contractRows = []
  periodGroupBy = []
  cogByContract = []
  vendorSpend = {}
})

describe("getContracts — currentSpend trailing-12mo cascade", () => {
  it("prefers ContractPeriod.totalSpend (tier 1) when non-zero", async () => {
    contractRows = [makeContract()]
    periodGroupBy = [{ contractId: "c-1", _sum: { totalSpend: 42000 } }]
    cogByContract = [{ contractId: "c-1", _sum: { extendedPrice: 10000 } }]
    vendorSpend = { "v-1": 99999 }

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(42000)
  })

  it("falls back to COG-by-contractId (tier 2) when tier 1 is zero", async () => {
    contractRows = [makeContract()]
    periodGroupBy = []
    cogByContract = [{ contractId: "c-1", _sum: { extendedPrice: 25000 } }]
    vendorSpend = { "v-1": 99999 }

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(25000)
  })

  it("falls back to the vendor's spend in the contract's scope (tier 3) when the contract has no matched spend", async () => {
    contractRows = [makeContract()]
    periodGroupBy = []
    cogByContract = []
    vendorSpend = { "v-1": 12500 }

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number; currentSpendSource?: string; terms?: unknown }>
    }
    expect(contracts[0].currentSpend).toBe(12500)
    expect(contracts[0].terms).toBeUndefined()
  })

  it("reads matched COG lines first and the vendor tier only through the accrual scope", async () => {
    contractRows = [makeContract({ additionalVendorIds: ["v-2"] })]

    await getContracts({})

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: {
        cOGRecord: { groupBy: ReturnType<typeof vi.fn>; aggregate: ReturnType<typeof vi.fn> }
      }
    }
    const calls = prisma.cOGRecord.groupBy.mock.calls as Array<
      [{ by: string[]; where: Record<string, unknown> }]
    >
    expect(calls.some(([a]) => a.by.includes("vendorId"))).toBe(false)
    const matched = calls.find(([a]) => a.by.join() === "contractId")
    expect(matched?.[0].where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(matched?.[0].where.category).toBeUndefined()

    const vendorCalls = prisma.cOGRecord.aggregate.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >
    expect(vendorCalls).toHaveLength(1)
    expect(vendorCalls[0][0].where.vendorId).toEqual({ in: ["v-1", "v-2"] })
    expect(vendorCalls[0][0].where.OR).toEqual([{ contractId: null }, { contractId: "c-1" }])
    expect(vendorCalls[0][0].where.facilityId).toBe("fac-test")
  })

  it("does not read the vendor tier for a contract that already has matched spend", async () => {
    contractRows = [makeContract()]
    cogByContract = [{ contractId: "c-1", _sum: { extendedPrice: 25000 } }]

    await getContracts({})

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { aggregate: ReturnType<typeof vi.fn> } }
    }
    expect(prisma.cOGRecord.aggregate).not.toHaveBeenCalled()
  })

  it("returns 0 when every tier is empty", async () => {
    contractRows = [makeContract()]

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(0)
  })

  it("resolves spend per-contract in a batch with no vendor-window cross-contamination", async () => {
    contractRows = [
      makeContract({ id: "c-1", vendorId: "v-1" }),
      makeContract({ id: "c-2", vendorId: "v-2" }),
      makeContract({ id: "c-3", vendorId: "v-1" }),
    ]
    periodGroupBy = [{ contractId: "c-1", _sum: { totalSpend: 50000 } }]
    cogByContract = [{ contractId: "c-2", _sum: { extendedPrice: 20000 } }]
    vendorSpend = { "v-1": 7500, "v-2": 3000 }

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ id: string; currentSpend: number }>
    }
    const byId = Object.fromEntries(contracts.map((c) => [c.id, c.currentSpend]))
    expect(byId["c-1"]).toBe(50000)
    expect(byId["c-2"]).toBe(20000)
    expect(byId["c-3"]).toBe(7500)
  })

  it("uses a 12-month window on the ContractPeriod + COG aggregations", async () => {
    contractRows = [makeContract()]

    await getContracts({})

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: {
        contractPeriod: { groupBy: ReturnType<typeof vi.fn> }
        cOGRecord: { groupBy: ReturnType<typeof vi.fn> }
      }
    }

    const periodCall = prisma.contractPeriod.groupBy.mock.calls[0][0] as {
      where: { periodEnd?: { gte?: Date; lte?: Date } }
    }
    expect(periodCall.where.periodEnd?.gte).toBeInstanceOf(Date)
    expect(periodCall.where.periodEnd?.lte).toBeInstanceOf(Date)
    const gte = periodCall.where.periodEnd!.gte!.getTime()
    const lte = periodCall.where.periodEnd!.lte!.getTime()
    const oneYearMs = 365 * 24 * 60 * 60 * 1000
    expect(Math.abs(lte - gte - oneYearMs)).toBeLessThan(86_400_000 * 2)

    const cogCalls = prisma.cOGRecord.groupBy.mock.calls as Array<
      [{ by: string[]; where: { transactionDate?: { gte?: Date; lte?: Date } } }]
    >
    const aggCalls = cogCalls.filter(([arg]) => arg.by.join() === "contractId")
    expect(aggCalls.length).toBeGreaterThanOrEqual(1)
    for (const [arg] of aggCalls) {
      expect(arg.where.transactionDate?.gte).toBeInstanceOf(Date)
      expect(arg.where.transactionDate?.lte).toBeInstanceOf(Date)
    }

    const { prisma: p2 } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { aggregate: ReturnType<typeof vi.fn> } }
    }
    const vendorCall = p2.cOGRecord.aggregate.mock.calls[0][0] as {
      where: { transactionDate?: { gte?: Date; lte?: Date } }
    }
    expect(vendorCall.where.transactionDate?.gte?.getTime()).toBe(gte)
    expect(vendorCall.where.transactionDate?.lte?.getTime()).toBe(lte)
  })
})
