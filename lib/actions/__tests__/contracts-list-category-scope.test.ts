import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractShape = {
  id: string
  vendorId: string
  additionalVendorIds: string[]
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
type VendorCogRow = {
  vendorId: string
  contractId: string | null
  category: string
  extendedPrice: number
}
type VendorTierWhere = {
  vendorId?: { in: string[] }
  OR?: Array<{ contractId: string | null }>
  category?: { in: string[] }
}

let contractRows: ContractShape[] = []
let periodGroupBy: GroupByPeriod = []
let cogByContract: GroupByCogContract = []
let vendorRows: VendorCogRow[] = []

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
        if (by.join() === "category") {
          return [...new Set(vendorRows.map((r) => r.category))].map((category) => ({
            category,
            _count: 1,
          }))
        }
        if (by.includes("contractId")) return cogByContract
        return []
      }),
      aggregate: vi.fn(async ({ where }: { where: VendorTierWhere }) => ({
        _sum: {
          extendedPrice: vendorRows
            .filter((r) => !where.vendorId || where.vendorId.in.includes(r.vendorId))
            .filter((r) => !where.OR || where.OR.some((b) => b.contractId === r.contractId))
            .filter((r) => !where.category || where.category.in.includes(r.category))
            .reduce((sum, r) => sum + r.extendedPrice, 0),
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

function makeContract(
  terms: ContractShape["terms"],
  overrides: Partial<ContractShape> = {},
): ContractShape {
  return {
    id: "c-1",
    vendorId: "v-1",
    additionalVendorIds: [],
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
  vendorRows = [
    { vendorId: "v-1", contractId: null, category: "Cat A", extendedPrice: 10000 },
    { vendorId: "v-1", contractId: null, category: "cat a ", extendedPrice: 500 },
    { vendorId: "v-1", contractId: null, category: "Cat B", extendedPrice: 20000 },
    { vendorId: "v-1", contractId: "c-other", category: "Cat A", extendedPrice: 40000 },
    { vendorId: "v-2", contractId: null, category: "Cat A", extendedPrice: 80000 },
  ]
})

describe("getContracts — the vendor tier follows the contract's term scope", () => {
  for (const [term, expected] of [
    [{ appliesTo: "specific_category", categories: ["Cat A"], tiers: [{ id: "t-1" }] }, 10500],
    [{ appliesTo: "all_products", categories: [], tiers: [{ id: "t-1" }] }, 30500],
  ] as const) {
    it(`${term.appliesTo} term with no matched spend: currentSpend is the vendor's unmatched spend in scope (${expected})`, async () => {
      contractRows = [makeContract([{ ...term, categories: [...term.categories], tiers: [...term.tiers] }])]

      const { contracts } = (await getContracts({})) as {
        contracts: Array<{ currentSpend: number }>
      }
      expect(contracts[0].currentSpend).toBe(expected)

      const { prisma } = (await import("@/lib/db")) as unknown as {
        prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
      }
      const calls = prisma.cOGRecord.groupBy.mock.calls as Array<[{ by: string[] }]>
      expect(calls.some(([arg]) => arg.by.includes("vendorId"))).toBe(false)
    })
  }

  it("a category-scoped contract with matched spend shows its matched spend", async () => {
    contractRows = [
      makeContract([
        { appliesTo: "specific_category", categories: ["Cat A"], tiers: [{ id: "t-1" }] },
      ]),
    ]
    cogByContract = [{ contractId: "c-1", _sum: { extendedPrice: 7000 } }]

    const { contracts } = (await getContracts({})) as {
      contracts: Array<{ currentSpend: number }>
    }
    expect(contracts[0].currentSpend).toBe(7000)
  })
})
