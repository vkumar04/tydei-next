import { describe, it, expect, vi, beforeEach } from "vitest"

type CogRow = {
  transactionDate?: Date
  extendedPrice: number
  category?: string | null
  vendorId?: string | null
  facilityId?: string | null
  contractId?: string | null
}

let cogFindMany: CogRow[] = []
let cogAllFacilityRows: CogRow[] | null = null
let cogAgg: { _sum: { extendedPrice: number | null } } = {
  _sum: { extendedPrice: 0 },
}
let cogGroupBy: Array<{
  category?: string | null
  contractId?: string | null
  _sum: { extendedPrice: number | null }
}> = []
let periodAgg: { _sum: { totalSpend: number | null } } = {
  _sum: { totalSpend: 0 },
}
let rebateFindMany: Array<{
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date | null
  collectionDate: Date | null
}> = []
let contractRow: Record<string, unknown> | null = null

let findManyCallCount = 0

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: undefined,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: vi.fn(async () => {
        findManyCallCount++
        if (cogAllFacilityRows !== null && findManyCallCount > 1) {
          return cogAllFacilityRows
        }
        return cogFindMany
      }),
      aggregate: vi.fn(async () => cogAgg),
      groupBy: vi.fn(async () => cogGroupBy),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => periodAgg),
    },
    rebate: {
      findMany: vi.fn(async () => rebateFindMany),
    },
    contract: {
      findMany: vi.fn(async () => []),
      findFirstOrThrow: vi.fn(async () => {
        if (!contractRow) throw new Error("not found")
        return contractRow
      }),
    },
    categoryMapping: {
      findMany: vi.fn(async () => []),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: "v-stryker" },
    user: { id: "u-1" },
  })),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

beforeEach(() => {
  vi.clearAllMocks()
  findManyCallCount = 0
  cogFindMany = []
  cogAllFacilityRows = null
  cogAgg = { _sum: { extendedPrice: 0 } }
  cogGroupBy = []
  periodAgg = { _sum: { totalSpend: 0 } }
  rebateFindMany = []
  contractRow = null
})

describe("getVendorSpendTrend — spend bucketed from cOGRecord (Bug 2)", () => {
  it("buckets cOGRecord by transactionDate year-month, NOT ContractPeriod", async () => {
    cogFindMany = [
      { transactionDate: new Date("2026-01-15"), extendedPrice: 100 },
      { transactionDate: new Date("2026-01-31"), extendedPrice: 50 },
      { transactionDate: new Date("2026-02-10"), extendedPrice: 200 },
    ]
    const { getVendorSpendTrend } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = (await getVendorSpendTrend({
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })) as Array<{ month: string; spend: number; rebate: number }>

    expect(result).toEqual([
      { month: "2026-01", spend: 150, rebate: 0 },
      { month: "2026-02", spend: 200, rebate: 0 },
    ])

    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { findMany: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.findMany.mock.calls[0][0] as {
      where: { vendorId?: string }
    }
    expect(call.where.vendorId).toBe("v-stryker")
  })

  it("layers Rebate rows by payPeriodEnd onto the same monthly bucket", async () => {
    cogFindMany = [
      { transactionDate: new Date("2026-03-05"), extendedPrice: 1000 },
    ]
    rebateFindMany = [
      {
        rebateEarned: 25,
        rebateCollected: 0,
        payPeriodEnd: new Date("2026-03-31"),
        collectionDate: null,
      },
    ]
    const { getVendorSpendTrend } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = (await getVendorSpendTrend({
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })) as Array<{ month: string; spend: number; rebate: number }>
    expect(result).toEqual([{ month: "2026-03", spend: 1000, rebate: 25 }])
  })
})

describe("getVendorContractDetail — spendToDate cOG fallback (Bug 3)", () => {
  it("falls back to matched cOGRecord.extendedPrice when ContractPeriod is empty", async () => {
    contractRow = {
      id: "c-stryker-1",
      vendorId: "v-stryker",
      facilityId: "f-1",
      contractFacilities: [],
      totalValue: 0,
      vendor: { id: "v-stryker", name: "Stryker", logoUrl: null },
      facility: { id: "f-1", name: "Lighthouse Surgical Center" },
      productCategory: null,
      terms: [],
      documents: [],
      periods: [],
      changeProposals: [],
    }
    periodAgg = { _sum: { totalSpend: 0 } }
    cogGroupBy = [{ contractId: "c-stryker-1", _sum: { extendedPrice: 1_700_000 } }]

    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-stryker-1")) as {
      lifetimeTotals: { spend: number }
    }
    expect(result.lifetimeTotals.spend).toBe(1_700_000)
  })

  it("prefers ContractPeriod when populated (persisted rollup wins)", async () => {
    contractRow = {
      id: "c-1",
      vendorId: "v-stryker",
      totalValue: 0,
      vendor: { id: "v-stryker", name: "Stryker", logoUrl: null },
      facility: { id: "f-1", name: "Lighthouse" },
      productCategory: null,
      terms: [],
      documents: [],
      periods: [],
      changeProposals: [],
    }
    periodAgg = { _sum: { totalSpend: 1_033_798 } }
    cogGroupBy = [{ contractId: "c-1", _sum: { extendedPrice: 690_620 } }]
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-1")) as {
      lifetimeTotals: { spend: number }
    }
    expect(result.lifetimeTotals.spend).toBe(1_033_798)
  })

  it("reads the contract's matched spend at its participating facilities, never filtered by vendor", async () => {
    contractRow = {
      id: "c-1",
      vendorId: "v-stryker",
      facilityId: "f-1",
      contractFacilities: [{ facilityId: "f-2" }],
      totalValue: 0,
      vendor: { id: "v-stryker", name: "Stryker", logoUrl: null },
      facility: { id: "f-1", name: "Lighthouse" },
      productCategory: null,
      terms: [],
      documents: [],
      periods: [],
      changeProposals: [],
    }
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    await getVendorContractDetail("c-1")
    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: {
        cOGRecord: { groupBy: ReturnType<typeof vi.fn> }
        contract: { findFirstOrThrow: ReturnType<typeof vi.fn> }
      }
    }
    const call = prisma.cOGRecord.groupBy.mock.calls[0][0] as {
      where: {
        contractId?: { in: string[] }
        vendorId?: string
        facilityId?: { in: string[] }
        matchStatus?: { in: string[] }
      }
    }
    expect(call.where.contractId).toEqual({ in: ["c-1"] })
    expect(call.where.vendorId).toBeUndefined()
    expect(call.where.facilityId).toEqual({ in: ["f-1", "f-2"] })
    expect(call.where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    const lookup = prisma.contract.findFirstOrThrow.mock.calls[0][0] as {
      where: unknown
    }
    expect(lookup.where).toEqual({
      AND: [
        { id: "c-1" },
        { vendorId: "v-stryker" },
      ],
    })
  })
})

describe("getVendorMarketShareByCategory — rich empty-state shape (Bug 5)", () => {
  it("returns {rows, uncategorizedSpend, totalVendorSpend} when ALL spend is uncategorized", async () => {
    cogFindMany = [{ facilityId: "f-1", extendedPrice: 0 }]
    cogAllFacilityRows = [
      { vendorId: "v-stryker", facilityId: "f-1", extendedPrice: 500_000, category: null, contractId: null },
      { vendorId: "v-stryker", facilityId: "f-1", extendedPrice: 12_964, category: null, contractId: null },
    ]
    const { getVendorMarketShareByCategory } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = (await getVendorMarketShareByCategory()) as {
      rows: Array<{ category: string; share: number }>
      uncategorizedSpend: number
      totalVendorSpend: number
    }
    expect(result.rows).toEqual([])
    expect(result.uncategorizedSpend).toBe(512_964)
    expect(result.totalVendorSpend).toBe(512_964)
  })

  it("returns categorized rows + uncategorized spend in mixed case", async () => {
    cogFindMany = [{ facilityId: "f-1", extendedPrice: 0 }]
    cogAllFacilityRows = [
      { vendorId: "v-stryker", facilityId: "f-1", extendedPrice: 100, category: "Joint Replacement", contractId: null },
      { vendorId: "v-stryker", facilityId: "f-1", extendedPrice: 50, category: null, contractId: null },
      { vendorId: "v-other", facilityId: "f-1", extendedPrice: 100, category: "Joint Replacement", contractId: null },
    ]
    const { getVendorMarketShareByCategory } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = (await getVendorMarketShareByCategory()) as {
      rows: Array<{ category: string; share: number }>
      uncategorizedSpend: number
      totalVendorSpend: number
    }
    expect(result.totalVendorSpend).toBe(150)
    expect(result.uncategorizedSpend).toBe(50)
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0].share).toBeCloseTo(50)
  })

  it("returns zeros when vendor has no COG at all", async () => {
    const { getVendorMarketShareByCategory } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = (await getVendorMarketShareByCategory()) as {
      rows: Array<unknown>
      uncategorizedSpend: number
      totalVendorSpend: number
    }
    expect(result).toEqual({
      rows: [],
      uncategorizedSpend: 0,
      totalVendorSpend: 0,
    })
  })
})

describe("getVendorContractDetail — effective rate on the canonical helper", () => {
  const baseContract = {
    id: "c-1",
    vendorId: "v-stryker",
    facilityId: "f-1",
    contractFacilities: [],
    totalValue: 0,
    vendor: { id: "v-stryker", name: "Stryker", logoUrl: null },
    facility: { id: "f-1", name: "Lighthouse" },
    productCategory: null,
    terms: [],
    documents: [],
    periods: [],
    changeProposals: [],
  }

  async function groupByMock() {
    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
    }
    return prisma.cOGRecord.groupBy
  }

  it("divides earned by matched spend inside the earned rows' own pay periods", async () => {
    contractRow = baseContract
    periodAgg = { _sum: { totalSpend: 0 } }
    rebateFindMany = [
      {
        rebateEarned: 3_000,
        rebateCollected: 0,
        payPeriodStart: new Date("2026-01-01T00:00:00Z"),
        payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
        collectionDate: null,
      } as (typeof rebateFindMany)[number],
    ]
    const groupBy = await groupByMock()
    groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by.includes("transactionDate")
        ? [
            {
              contractId: "c-1",
              transactionDate: new Date("2026-02-10T00:00:00Z"),
              _sum: { extendedPrice: 100_000 },
            },
            {
              contractId: "c-1",
              transactionDate: new Date("2026-05-10T00:00:00Z"),
              _sum: { extendedPrice: 400_000 },
            },
          ]
        : [{ contractId: "c-1", _sum: { extendedPrice: 500_000 } }],
    )

    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-1")) as {
      lifetimeTotals: {
        spend: number
        rebateEarned: number
        effectiveRatePct: number | null
        effectiveRateBasisSpend: number
      }
    }
    expect(result.lifetimeTotals.spend).toBe(500_000)
    expect(result.lifetimeTotals.rebateEarned).toBe(3_000)
    expect(result.lifetimeTotals.effectiveRateBasisSpend).toBe(100_000)
    expect(result.lifetimeTotals.effectiveRatePct).toBeCloseTo(3, 6)
  })

  it("has no effective rate when nothing has been earned", async () => {
    contractRow = baseContract
    rebateFindMany = []
    const groupBy = await groupByMock()
    groupBy.mockImplementation(async () => [
      { contractId: "c-1", _sum: { extendedPrice: 500_000 } },
    ])
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-1")) as {
      lifetimeTotals: { effectiveRatePct: number | null }
    }
    expect(result.lifetimeTotals.effectiveRatePct).toBeNull()
  })
})
