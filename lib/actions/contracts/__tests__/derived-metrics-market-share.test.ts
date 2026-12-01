import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "f1" },
    user: { id: "u1" },
  })),
}))

const VENDOR_ID = "v_stryker"
const OTHER_VENDOR = "v_other"

const fixture = [
  {
    vendorId: VENDOR_ID,
    category: "Spine",
    extendedPrice: 100,
    contractId: null,
    matchStatus: "off_contract",
  },
  {
    vendorId: OTHER_VENDOR,
    category: "Spine",
    extendedPrice: 100,
    contractId: null,
    matchStatus: "off_contract",
  },
  {
    vendorId: VENDOR_ID,
    category: null,
    extendedPrice: 240,
    contractId: "c_v_spine",
    matchStatus: "on_contract",
  },
  {
    vendorId: OTHER_VENDOR,
    category: null,
    extendedPrice: 60,
    contractId: "c_o_spine",
    matchStatus: "on_contract",
  },
]

const contracts = [
  { id: "c_v_spine", productCategory: { name: "Spine" } },
  { id: "c_o_spine", productCategory: { name: "Spine" } },
]

const cOGCount = vi.fn()
const cOGFindMany = vi.fn()
const contractFindFirstOrThrow = vi.fn()
const contractFindMany = vi.fn()
const categoryMappingFindMany = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      count: cOGCount,
      findMany: cOGFindMany,
    },
    contract: {
      findFirstOrThrow: contractFindFirstOrThrow,
      findMany: contractFindMany,
    },
    categoryMapping: {
      findMany: categoryMappingFindMany,
    },
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  categoryMappingFindMany.mockResolvedValue([])
  cOGCount.mockResolvedValue(0)
  contractFindFirstOrThrow.mockResolvedValue({
    vendorId: VENDOR_ID,
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2026-12-31"),
    productCategory: { name: "Spine" },
    terms: [],
    contractCategories: [],
  })
  contractFindMany.mockResolvedValue(contracts)
  cOGFindMany.mockResolvedValue(fixture)
})

afterEach(() => {
  vi.resetModules()
})

describe("computeContractMetrics market share fallback", () => {
  it("counts COG rows with category=null + matched contract via effectiveCategoryOf fallback", async () => {
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )

    const result = await computeContractMetrics({ contractId: "c_target" })

    expect(result.vendorSpendInCategories).toBe(340)
    expect(result.totalSpendInCategories).toBe(500)
    expect(result.currentMarketShare).toBe(68.0)
  })

  it("loads the contract through the shared-contract ownership scope", async () => {
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )
    await computeContractMetrics({ contractId: "c_target" })
    const where = contractFindFirstOrThrow.mock.calls[0]![0].where
    expect(where.id).toBe("c_target")
    expect(where.OR).toEqual([
      { facilityId: expect.any(String) },
      { contractFacilities: { some: { facilityId: expect.any(String) } } },
    ])
    expect(where.facilityId).toBeUndefined()
  })

  it("returns null currentMarketShare when no spend exists in scope", async () => {
    cOGFindMany.mockResolvedValueOnce([])
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )

    const result = await computeContractMetrics({ contractId: "c_target" })

    expect(result.currentMarketShare).toBeNull()
    expect(result.vendorSpendInCategories).toBe(0)
    expect(result.totalSpendInCategories).toBe(0)
  })

  it("counts on_contract rows via category fallback when computing complianceRate", async () => {
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )

    const result = await computeContractMetrics({ contractId: "c_target" })

    expect(result.cogRowsTotal).toBe(2)
    expect(result.cogRowsOnContract).toBe(1)
    expect(result.complianceRate).toBe(50.0)
  })

  it("includes categories from the ContractProductCategory join (Charles 2026-06-09)", async () => {
    contractFindFirstOrThrow.mockResolvedValueOnce({
      vendorId: VENDOR_ID,
      effectiveDate: new Date("2025-01-01"),
      expirationDate: new Date("2026-12-31"),
      productCategory: { name: "Trauma" },
      terms: [],
      contractCategories: [{ productCategory: { name: "Spine" } }],
    })
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )

    const result = await computeContractMetrics({ contractId: "c_target" })

    expect(result.vendorSpendInCategories).toBe(340)
    expect(result.totalSpendInCategories).toBe(500)
    expect(result.currentMarketShare).toBe(68.0)
  })

  it("ignores spend in categories outside the contract's scope", async () => {
    cOGFindMany.mockResolvedValueOnce([
      ...fixture,
      {
        vendorId: VENDOR_ID,
        category: "Cardiology",
        extendedPrice: 9_999,
        contractId: null,
      },
      {
        vendorId: OTHER_VENDOR,
        category: "Cardiology",
        extendedPrice: 9_999,
        contractId: null,
      },
    ])
    const { computeContractMetrics } = await import(
      "@/lib/actions/contracts/derived-metrics"
    )

    const result = await computeContractMetrics({ contractId: "c_target" })

    expect(result.vendorSpendInCategories).toBe(340)
    expect(result.totalSpendInCategories).toBe(500)
    expect(result.currentMarketShare).toBe(68.0)
  })
})
