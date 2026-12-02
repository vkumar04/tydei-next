import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractShape = {
  id: string
  vendorId: string
  totalValue: number
  rebates: Array<{
    rebateEarned: number
    rebateCollected: number
    payPeriodEnd: Date | null
    collectionDate: Date | null
  }>
  terms: Array<{
    appliesTo: string
    categories: string[]
    tiers: Array<{ id: string }>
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
type GroupByCogVendor = Array<{
  vendorId: string | null
  _sum: { extendedPrice: number | null }
}>
type GroupByCogVendorCategory = Array<{
  vendorId: string | null
  category: string | null
  _sum: { extendedPrice: number | null }
}>

let contractRows: ContractShape[] = []
let periodGroupBy: GroupByPeriod = []
let cogByContract: GroupByCogContract = []
let cogByVendor: GroupByCogVendor = []
let cogByVendorCategory: GroupByCogVendorCategory = []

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
        if (by.includes("vendorId") && by.includes("category")) {
          return cogByVendorCategory
        }
        if (by.includes("contractId")) return cogByContract
        if (by.includes("vendorId")) return cogByVendor
        return []
      }),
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

function makeContract(
  terms: ContractShape["terms"],
  overrides: Partial<ContractShape> = {},
): ContractShape {
  return {
    id: "c-1",
    vendorId: "v-1",
    totalValue: 100000,
    rebates: [],
    terms,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  contractRows = []
  periodGroupBy = []
  cogByContract = []
  cogByVendor = []
  cogByVendorCategory = []
})

describe("getContracts — category-scoped trailing-12mo cascade (Charles W1.U-A)", () => {
  it("specific_category term: currentSpend reflects only Cat A ($10K, not $30K)", async () => {
    contractRows = [
      makeContract([
        {
          appliesTo: "specific_category",
          categories: ["Cat A"],
          tiers: [{ id: "t-1" }],
        },
      ]),
    ]
    periodGroupBy = []
    cogByContract = []
    cogByVendor = [{ vendorId: "v-1", _sum: { extendedPrice: 30000 } }]
    cogByVendorCategory = [
      { vendorId: "v-1", category: "Cat A", _sum: { extendedPrice: 10000 } },
    ]

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ id: string; currentSpend: number }>
    }
    expect(contracts).toHaveLength(1)
    expect(contracts[0].currentSpend).toBe(10000)
    expect(contracts[0].currentSpend).not.toBe(30000)

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: {
        cOGRecord: {
          groupBy: ReturnType<typeof vi.fn>
        }
      }
    }
    const calls = prisma.cOGRecord.groupBy.mock.calls as Array<
      [
        {
          by: string[]
          where: {
            category?: { in: string[] }
            vendorId?: { in: string[] }
          }
        },
      ]
    >
    const categoryCall = calls.find(
      ([arg]) => arg.by.includes("vendorId") && arg.by.includes("category"),
    )
    expect(categoryCall).toBeDefined()
    expect(categoryCall![0].where.category).toEqual({ in: ["Cat A"] })
    expect(categoryCall![0].where.vendorId).toEqual({ in: ["v-1"] })
  })

  it("all_products term: currentSpend reflects full vendor spend ($30K)", async () => {
    contractRows = [
      makeContract([
        {
          appliesTo: "all_products",
          categories: [],
          tiers: [{ id: "t-1" }],
        },
      ]),
    ]
    periodGroupBy = []
    cogByContract = []
    cogByVendor = [{ vendorId: "v-1", _sum: { extendedPrice: 30000 } }]
    cogByVendorCategory = []

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(30000)

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: {
        cOGRecord: {
          groupBy: ReturnType<typeof vi.fn>
        }
      }
    }
    const calls = prisma.cOGRecord.groupBy.mock.calls as Array<
      [{ by: string[] }]
    >
    const categoryCall = calls.find(
      ([arg]) => arg.by.includes("vendorId") && arg.by.includes("category"),
    )
    expect(categoryCall).toBeUndefined()
  })
})
