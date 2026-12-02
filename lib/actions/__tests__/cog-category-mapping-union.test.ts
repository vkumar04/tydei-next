import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const FACILITY_ID = "f_lighthouse"

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      groupBy: vi.fn(async () => [
        { category: "JOINT", _count: { _all: 4 }, _sum: { extendedPrice: 1000 } },
      ]),
    },
    contractPricing: {
      groupBy: vi.fn(async () => [
        { category: "Joints-Ortho", _count: { _all: 7 } },
      ]),
    },
    categoryMapping: {
      findMany: vi.fn(async () => []),
    },
    productCategory: {
      findMany: vi.fn(async () => [
        { name: "Joint Replacement" },
        { name: "Sports Medicine" },
      ]),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: FACILITY_ID },
    user: { id: "u1" },
  })),
}))

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.resetModules())

describe("getCOGCategoryMappings unions price-file categories (Bug 1/10)", () => {
  it("surfaces a category that exists only in ContractPricing", async () => {
    const { getCOGCategoryMappings } = await import(
      "@/lib/actions/cog-category-mapping"
    )
    const rows = await getCOGCategoryMappings()
    const labels = rows.map((r) => r.category)
    expect(labels).toContain("JOINT")
    expect(labels).toContain("Joints-Ortho")
    const priceOnly = rows.find((r) => r.category === "Joints-Ortho")
    expect(priceOnly!.recordCount).toBe(7)
    expect(priceOnly!.totalSpend).toBe(0)
  })
})
