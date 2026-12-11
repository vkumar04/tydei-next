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
let carveOutMax: Record<string, number> = {}

let findManyCallCount = 0

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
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
    contractPricing: {
      groupBy: vi.fn(async (args: { where: { contractId: { in: string[] } } }) =>
        args.where.contractId.in
          .filter((id) => carveOutMax[id] !== undefined)
          .map((id) => ({ contractId: id, _max: { carveOutPercent: carveOutMax[id] } })),
      ),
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
  carveOutMax = {}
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

  it("reads matched COG spend and never the ContractPeriod rollup", async () => {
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
    expect(result.lifetimeTotals.spend).toBe(690_620)
    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { contractPeriod: { aggregate: ReturnType<typeof vi.fn> } }
    }
    expect(prisma.contractPeriod.aggregate).not.toHaveBeenCalled()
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

describe("getVendorContractDetail — lifetime spend stops at today", () => {
  it("leaves COG dated after today out of the lifetime spend", async () => {
    contractRow = {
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
    const before = Date.now()
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    await getVendorContractDetail("c-1")
    const { prisma } = (await import("@/lib/db")) as unknown as {
      prisma: { cOGRecord: { groupBy: ReturnType<typeof vi.fn> } }
    }
    const call = prisma.cOGRecord.groupBy.mock.lastCall![0] as {
      where: { transactionDate?: { lte?: Date } }
    }
    const lte = call.where.transactionDate?.lte
    expect(lte).toBeInstanceOf(Date)
    expect(lte!.getTime()).toBeGreaterThanOrEqual(before)
    expect(lte!.getTime()).toBeLessThanOrEqual(Date.now())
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

describe("getVendorContractDetail — vendor effective rate", () => {
  const baseContract = {
    id: "c-1",
    vendorId: "v-stryker",
    facilityId: "f-1",
    contractFacilities: [],
    totalValue: 0,
    vendor: { id: "v-stryker", name: "Stryker", logoUrl: null },
    facility: { id: "f-1", name: "Lighthouse" },
    productCategory: null,
    terms: [] as Array<{ termType: string; tiers: Array<{ rebateType: string; rebateValue: number }> }>,
    documents: [],
    periods: [],
    changeProposals: [],
  }

  type Totals = {
    spend: number
    rebateEarned: number
    effectiveRatePct: number | null
    effectiveRateHidden: boolean
  }

  async function detail(
    earned: number,
    terms: typeof baseContract.terms,
  ): Promise<Totals> {
    contractRow = { ...baseContract, terms }
    rebateFindMany = [
      {
        rebateEarned: earned,
        rebateCollected: 0,
        payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
        collectionDate: null,
      },
    ]
    cogGroupBy = [{ contractId: "c-1", _sum: { extendedPrice: 500_000 } }]
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-1")) as { lifetimeTotals: Totals }
    return result.lifetimeTotals
  }

  const percentTerm = (fraction: number) => ({
    termType: "spend_rebate",
    tiers: [{ rebateType: "percent_of_spend", rebateValue: fraction }],
  })

  it("divides lifetime earned by lifetime contract-tagged spend", async () => {
    const t = await detail(3_000, [])
    expect(t.spend).toBe(500_000)
    expect(t.rebateEarned).toBe(3_000)
    expect(t.effectiveRatePct).toBeCloseTo(0.6, 6)
    expect(t.effectiveRateHidden).toBe(false)
  })

  it("shows a rate at the top tier rate", async () => {
    const t = await detail(25_000, [percentTerm(0.05)])
    expect(t.effectiveRatePct).toBeCloseTo(5, 6)
    expect(t.effectiveRateHidden).toBe(false)
  })

  it("hides a rate above the top tier rate (S&N: 26.81% over a 20% top tier)", async () => {
    const t = await detail(134_050, [percentTerm(0.2)])
    expect(t.effectiveRatePct).toBeNull()
    expect(t.effectiveRateHidden).toBe(true)
  })

  it("shows a carve-out contract's rate under its highest pricing carve-out rate (Flex: 17.51% under 18.85%)", async () => {
    carveOutMax = { "c-1": 0.1885 }
    const t = await detail(87_550, [
      { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] },
    ])
    expect(t.effectiveRatePct).toBeCloseTo(17.51, 6)
    expect(t.effectiveRateHidden).toBe(false)
  })

  it("caps a carve-out contract with no pricing carve-out rate at 100%, never at its 0% tiers", async () => {
    const shown = await detail(87_550, [
      { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] },
    ])
    expect(shown.effectiveRatePct).toBeCloseTo(17.51, 6)
    expect(shown.effectiveRateHidden).toBe(false)
    const hidden = await detail(600_000, [
      { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] },
    ])
    expect(hidden.effectiveRatePct).toBeNull()
    expect(hidden.effectiveRateHidden).toBe(true)
  })

  it("falls back to the percent-tier ceiling when a carve-out term has no pricing carve-out rate", async () => {
    const terms = [
      { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] },
      { termType: "spend_rebate", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0.2 }] },
    ]
    const shown = await detail(87_550, terms)
    expect(shown.effectiveRatePct).toBeCloseTo(17.51, 6)
    expect(shown.effectiveRateHidden).toBe(false)
    const hidden = await detail(134_050, terms)
    expect(hidden.effectiveRatePct).toBeNull()
    expect(hidden.effectiveRateHidden).toBe(true)
  })

  it("hides a carve-out contract's rate above its highest pricing carve-out rate", async () => {
    carveOutMax = { "c-1": 0.1 }
    const t = await detail(87_550, [
      { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] },
    ])
    expect(t.effectiveRatePct).toBeNull()
    expect(t.effectiveRateHidden).toBe(true)
  })

  it("has no effective rate when nothing has been earned", async () => {
    const t = await detail(0, [])
    expect(t.effectiveRatePct).toBe(0)
    expect(t.effectiveRateHidden).toBe(false)
  })

  it("has no effective rate when there is no contract-tagged spend", async () => {
    contractRow = { ...baseContract }
    rebateFindMany = []
    cogGroupBy = []
    const { getVendorContractDetail } = await import(
      "@/lib/actions/vendor-contracts"
    )
    const result = (await getVendorContractDetail("c-1")) as { lifetimeTotals: Totals }
    expect(result.lifetimeTotals.effectiveRatePct).toBeNull()
    expect(result.lifetimeTotals.effectiveRateHidden).toBe(false)
  })
})
