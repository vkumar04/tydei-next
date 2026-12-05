import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  cogFindMany: vi.fn(),
  vendorFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: { findMany: m.cogFindMany },
    vendor: { findMany: m.vendorFindMany },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

import { getFacilityCategorySpend } from "@/lib/actions/cog/facility-category-spend"

beforeEach(() => {
  vi.clearAllMocks()
  m.cogFindMany.mockResolvedValue([
    { vendorId: "v-1", category: "Joint Replacement", extendedPrice: 1000 },
  ])
  m.vendorFindMany.mockResolvedValue([{ id: "v-1", name: "Stryker", displayName: null }])
})

describe("getFacilityCategorySpend", () => {
  it("reads the trailing 12 months ending today, so future-dated COG is left out", async () => {
    const result = await getFacilityCategorySpend()
    expect(result.rows[0]!.totalSpend).toBe(1000)
    const where = m.cogFindMany.mock.calls[0]![0].where
    expect(where.facilityId).toBe("fac-1")
    const { gte, lte } = where.transactionDate as { gte: Date; lte: Date }
    expect(Math.abs(lte.getTime() - Date.now())).toBeLessThan(60_000)
    const expectedStart = new Date(lte)
    expectedStart.setMonth(expectedStart.getMonth() - 12)
    expect(gte.getTime()).toBe(expectedStart.getTime())
  })
})
