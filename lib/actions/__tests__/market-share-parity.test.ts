import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const FACILITY_ID = "f_lighthouse"
const VENDOR_ID = "v_stryker"
const OTHER_VENDOR_ID = "v_other"

const fixture = [
  {
    vendorId: VENDOR_ID,
    category: "Spine",
    extendedPrice: 100,
    contractId: null,
    facilityId: FACILITY_ID,
    transactionDate: new Date(),
  },
  {
    vendorId: OTHER_VENDOR_ID,
    category: "Spine",
    extendedPrice: 100,
    contractId: null,
    facilityId: FACILITY_ID,
    transactionDate: new Date(),
  },
  {
    vendorId: VENDOR_ID,
    category: null,
    extendedPrice: 80,
    contractId: "c1",
    facilityId: FACILITY_ID,
    transactionDate: new Date(),
  },
  {
    vendorId: OTHER_VENDOR_ID,
    category: null,
    extendedPrice: 20,
    contractId: "c2",
    facilityId: FACILITY_ID,
    transactionDate: new Date(),
  },
]

const contracts = [
  { id: "c1", productCategory: { name: "Ortho-Extremity" } },
  { id: "c2", productCategory: { name: "Ortho-Extremity" } },
]

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: vi.fn(async (args: { distinct?: string[] }) => {
        if (args.distinct?.includes("facilityId")) {
          return [{ facilityId: FACILITY_ID }]
        }
        return fixture
      }),
    },
    contract: {
      findMany: vi.fn(async () => contracts),
      findFirst: vi.fn(async () => null),
    },
    categoryMapping: {
      findMany: vi.fn(async () => []),
    },
    contractPricing: {
      findMany: vi.fn(async () => []),
    },
    productCategory: {
      findMany: vi.fn(async () => []),
    },
  },
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T>(v: T) => v,
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: FACILITY_ID },
    user: { id: "u1" },
  })),
  requireVendor: vi.fn(async () => ({
    vendor: { id: VENDOR_ID },
    user: { id: "u1" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
  contractsOwnedByFacility: () => ({}),
}))

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.resetModules()
})

describe("market-share parity: facility action vs vendor action", () => {
  it("produces identical per-category share% for the same vendor", async () => {
    const { getCategoryMarketShareForVendor } = await import(
      "@/lib/actions/cog/category-market-share"
    )
    const { getVendorMarketShareByCategory } = await import(
      "@/lib/actions/vendor-dashboard"
    )

    const facilityResult = await getCategoryMarketShareForVendor({
      vendorId: VENDOR_ID,
    })
    const vendorResult = await getVendorMarketShareByCategory()

    const facilityByCategory = new Map(
      facilityResult.rows.map((r) => [r.category, Number(r.sharePct.toFixed(6))]),
    )
    const vendorByCategory = new Map(
      vendorResult.rows.map((r) => [r.category, Number(r.share.toFixed(6))]),
    )

    for (const [cat, share] of vendorByCategory.entries()) {
      expect(facilityByCategory.get(cat)).toBeCloseTo(share, 5)
    }

    expect(vendorResult.totalVendorSpend).toBe(facilityResult.totalVendorSpend)
    expect(vendorResult.uncategorizedSpend).toBe(facilityResult.uncategorizedSpend)
  })

  it("applies the contract-category fallback to BOTH numerator and denominator", async () => {
    const { getCategoryMarketShareForVendor } = await import(
      "@/lib/actions/cog/category-market-share"
    )
    const result = await getCategoryMarketShareForVendor({ vendorId: VENDOR_ID })
    const ortho = result.rows.find((r) => r.category === "Ortho-Extremity")
    expect(ortho).toBeDefined()
    expect(ortho!.vendorSpend).toBe(80)
    expect(ortho!.categoryTotal).toBe(100)
    expect(ortho!.sharePct).toBeCloseTo(80, 6)
  })

  it("vendor action sees the same Ortho-Extremity share via fallback", async () => {
    const { getVendorMarketShareByCategory } = await import(
      "@/lib/actions/vendor-dashboard"
    )
    const result = await getVendorMarketShareByCategory()
    const ortho = result.rows.find((r) => r.category === "Ortho-Extremity")
    expect(ortho).toBeDefined()
    expect(ortho!.share).toBeCloseTo(80, 6)
  })
})
