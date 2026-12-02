import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { productBenchmark: { findMany: mocks.findMany } },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "u-vendor" } })),
  requireVendor: vi.fn(async () => ({
    vendor: { id: "vend-1", name: "Acme Surgical" },
    user: { id: "u-vendor" },
  })),
  requireFacility: vi.fn(),
  requireAdmin: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => undefined),
  callerFacilityDivisionIds: vi.fn(async () => undefined),
}))

vi.mock("@/lib/divisions/category-scope", () => ({
  divisionCategoryKeySet: vi.fn(async () => undefined),
  categoryInDivisionScope: vi.fn(() => true),
}))

import { getVendorBenchmarks } from "@/lib/actions/prospective"

function storedRow(over: Record<string, unknown> = {}) {
  return {
    id: "b-1",
    vendorId: "vend-1",
    vendorItemNo: "Cemented Knee",
    description: null,
    category: null,
    nationalAvgPrice: { toString: () => "3300" },
    percentile25: null,
    percentile50: null,
    percentile75: null,
    minPrice: { toString: () => "2850" },
    maxPrice: null,
    currentPrice: { toString: () => "3800" },
    annualUnits: 240,
    sampleSize: null,
    dataDate: null,
    source: "vendor_upload",
    createdAt: new Date("2026-07-29T00:00:00Z"),
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("getVendorBenchmarks — row mapping", () => {
  it("returns the workbook's current price and annual units", async () => {
    mocks.findMany.mockResolvedValue([storedRow()])
    const [row] = await getVendorBenchmarks()
    expect(row!.currentPrice).toBe(3800)
    expect(row!.annualUnits).toBe(240)
    expect(row!.nationalAvgPrice).toBe(3300)
    expect(row!.minPrice).toBe(2850)
  })

  it("maps an absent column to 0, the signal every consumer keys off", async () => {
    mocks.findMany.mockResolvedValue([
      storedRow({ currentPrice: null, annualUnits: null }),
    ])
    const [row] = await getVendorBenchmarks()
    expect(row!.currentPrice).toBe(0)
    expect(row!.annualUnits).toBe(0)
    expect(Number.isNaN(row!.currentPrice)).toBe(false)
  })

  it("returns plain numbers, never Decimal objects", async () => {
    mocks.findMany.mockResolvedValue([storedRow()])
    const [row] = await getVendorBenchmarks()
    expect(typeof row!.currentPrice).toBe("number")
    expect(typeof row!.annualUnits).toBe("number")
  })

  it("stays scoped to the session vendor's own rows", async () => {
    mocks.findMany.mockResolvedValue([])
    await getVendorBenchmarks()
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { vendorId: "vend-1" } }),
    )
  })
})
