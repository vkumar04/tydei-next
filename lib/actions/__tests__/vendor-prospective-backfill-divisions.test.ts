import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  state,
  facilityFindFirstMock,
  cogFindManyMock,
  cogAggregateMock,
  divisionFindManyMock,
  benchmarkFindManyMock,
  requireVendorDivisionScopeMock,
} = vi.hoisted(() => ({
  state: {
    divisionIds: undefined as string[] | undefined,
    divisionCategories: {} as Record<string, string[]>,
  },
  facilityFindFirstMock: vi.fn(),
  cogFindManyMock: vi.fn(),
  cogAggregateMock: vi.fn(),
  divisionFindManyMock: vi.fn(),
  benchmarkFindManyMock: vi.fn(),
  requireVendorDivisionScopeMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findFirst: facilityFindFirstMock },
    cOGRecord: { findMany: cogFindManyMock, aggregate: cogAggregateMock },
    vendorDivision: { findMany: divisionFindManyMock },
    productBenchmark: { findMany: benchmarkFindManyMock },
    pendingContract: { findFirst: vi.fn(), update: vi.fn() },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireVendor: vi.fn() }))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => state.divisionIds),
  divisionScopeWhere: vi.fn(async (ids: string[] | undefined) =>
    ids === undefined ? {} : { vendorDivisionId: { in: ids } },
  ),
  requireVendorDivisionScope: requireVendorDivisionScopeMock,
}))

import { getVendorProspectiveAnalysis } from "@/lib/actions/vendor-prospective"
import type { VendorProspectiveAnalysisInput } from "@/lib/actions/vendor-prospective"

const COG_ROWS = [
  { vendorItemNo: "K-1", extendedPrice: 200_000, quantity: 10, category: "Joint Replacement" },
  { vendorItemNo: "K-2", extendedPrice: 50_000, quantity: 5, category: "joint  replacement " },
  { vendorItemNo: "S-1", extendedPrice: 150_000, quantity: 20, category: "Spine" },
  { vendorItemNo: "T-1", extendedPrice: 57_816, quantity: 8, category: "Trauma" },
]
const WHOLE_VENDOR = 457_816

const BASE_INPUT: VendorProspectiveAnalysisInput = {
  facilityId: "fac-1",
  contractVariant: "USAGE_SPEND",
  pricingScenarios: [
    { scenarioName: "Target", unitPrice: 100, estimatedAnnualVolume: 100, rebatePercent: 2 },
  ],
  targetGrossMarginPercent: 0.4,
  minimumAcceptableGrossMarginPercent: 0.25,
  targetVendorShare: 0.5,
}

beforeEach(() => {
  vi.clearAllMocks()
  state.divisionIds = undefined
  state.divisionCategories = {
    "div-recon": ["Joint Replacement"],
    "div-empty": [],
    "div-spine": ["SPINE"],
  }
  requireVendorDivisionScopeMock.mockImplementation(async () => ({
    vendor: { id: "vendor-stryker", name: "Stryker" },
    user: { id: "user-1" },
    divisionIds: state.divisionIds,
  }))
  facilityFindFirstMock.mockResolvedValue({ id: "fac-1", name: "Lighthouse Surgical Center", type: "asc" })
  benchmarkFindManyMock.mockResolvedValue([])
  cogFindManyMock.mockResolvedValue(COG_ROWS)
  divisionFindManyMock.mockImplementation(async (args: { where: { id: { in: string[] } } }) =>
    args.where.id.in.map((id) => ({ categories: state.divisionCategories[id] ?? [] })),
  )
})

function currentRevenue(result: Awaited<ReturnType<typeof getVendorProspectiveAnalysis>>): number {
  return result.penetrationAnalysis.currentAnnualRevenue
}

describe("getVendorProspectiveAnalysis — penetration backfill follows the caller's divisions", () => {
  it("gates on requireVendorDivisionScope", async () => {
    await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(requireVendorDivisionScopeMock).toHaveBeenCalledTimes(1)
  })

  it("an unrestricted caller keeps the whole-vendor figure", async () => {
    const result = await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(currentRevenue(result)).toBe(WHOLE_VENDOR)
    const where = cogFindManyMock.mock.calls[0]?.[0]?.where as Record<string, unknown>
    expect(where.facilityId).toBe("fac-1")
    expect(where.vendorId).toBe("vendor-stryker")
  })

  it("bounds the backfill to the trailing 12 months ending today, like the Current State card", async () => {
    const before = Date.now()
    await getVendorProspectiveAnalysis(BASE_INPUT)
    const after = Date.now()
    const where = cogFindManyMock.mock.calls[0]?.[0]?.where as {
      transactionDate: { gte: Date; lte: Date }
    }
    expect(where.transactionDate.lte).toBeInstanceOf(Date)
    expect(where.transactionDate.lte.getTime()).toBeGreaterThanOrEqual(before)
    expect(where.transactionDate.lte.getTime()).toBeLessThanOrEqual(after)
    const expectedStart = new Date(where.transactionDate.lte)
    expectedStart.setMonth(expectedStart.getMonth() - 12)
    expect(where.transactionDate.gte.getTime()).toBe(expectedStart.getTime())
  })

  it("a restricted caller in a [Joint Replacement] division sums only those categories, canonicalized", async () => {
    state.divisionIds = ["div-recon"]
    const result = await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(currentRevenue(result)).toBe(250_000)
    expect(result.warnings.some((w) => w.includes("estimated from your own sales"))).toBe(true)
  })

  it("intersects the division's categories with the categories the user entered", async () => {
    state.divisionIds = ["div-recon", "div-spine"]
    const result = await getVendorProspectiveAnalysis({
      ...BASE_INPUT,
      estimatedSpendCategory: " spine ",
    })
    expect(currentRevenue(result)).toBe(150_000)
  })

  it("an entered category outside the caller's divisions yields no spend", async () => {
    state.divisionIds = ["div-recon"]
    const result = await getVendorProspectiveAnalysis({
      ...BASE_INPUT,
      estimatedCategorySpends: [{ category: "Trauma", spend: null }],
    })
    expect(currentRevenue(result)).toBe(0)
  })

  it("a restricted caller whose divisions have no categories gets no backfill and a warning", async () => {
    state.divisionIds = ["div-empty"]
    const result = await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(currentRevenue(result)).toBe(0)
    expect(result.warnings.some((w) => w.includes("no product categories assigned"))).toBe(true)
    expect(result.warnings.some((w) => w.includes("estimated from your own sales"))).toBe(false)
  })

  it("a restricted caller with zero divisions gets no backfill either", async () => {
    state.divisionIds = []
    const result = await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(currentRevenue(result)).toBe(0)
  })

  it("never runs the old vendor-wide aggregate", async () => {
    state.divisionIds = ["div-recon"]
    await getVendorProspectiveAnalysis(BASE_INPUT)
    expect(cogAggregateMock).not.toHaveBeenCalled()
  })

  it("an entered facility total skips the backfill for everyone", async () => {
    state.divisionIds = ["div-empty"]
    const result = await getVendorProspectiveAnalysis({
      ...BASE_INPUT,
      facilityEstimatedAnnualSpend: 1_000_000,
    })
    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(result.warnings.some((w) => w.includes("no product categories assigned"))).toBe(false)
  })
})
