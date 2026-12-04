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

describe("getContracts — no category or vendor fallback for a contract without matched spend", () => {
  for (const term of [
    { appliesTo: "specific_category", categories: ["Cat A"], tiers: [{ id: "t-1" }] },
    { appliesTo: "all_products", categories: [], tiers: [{ id: "t-1" }] },
  ]) {
    it(`${term.appliesTo} term: currentSpend is $0, not the vendor's or category's spend`, async () => {
      contractRows = [makeContract([term])]
      cogByVendor = [{ vendorId: "v-1", _sum: { extendedPrice: 30000 } }]
      cogByVendorCategory = [
        { vendorId: "v-1", category: "Cat A", _sum: { extendedPrice: 10000 } },
      ]

      const { contracts } = (await getContracts({})) as {
        contracts: Array<{ currentSpend: number }>
      }
      expect(contracts[0].currentSpend).toBe(0)

      const { prisma } = (await import("@/lib/db")) as unknown as {
        prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
      }
      const calls = prisma.cOGRecord.groupBy.mock.calls as Array<
        [{ by: string[]; where: { category?: unknown } }]
      >
      expect(calls.some(([arg]) => arg.by.includes("vendorId"))).toBe(false)
      expect(calls.some(([arg]) => arg.where.category !== undefined)).toBe(false)
    })
  }

  it("a category-scoped contract with matched spend shows its matched spend", async () => {
    contractRows = [
      makeContract([
        { appliesTo: "specific_category", categories: ["Cat A"], tiers: [{ id: "t-1" }] },
      ]),
    ]
    cogByContract = [{ contractId: "c-1", _sum: { extendedPrice: 7000 } }]
    cogByVendorCategory = [
      { vendorId: "v-1", category: "Cat A", _sum: { extendedPrice: 10000 } },
    ]

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(7000)
  })
})
