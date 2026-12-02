import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  pricing: [] as Row[],
  cog: [] as Row[],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contractPricing: { findMany: async () => h.pricing },
    cOGRecord: {
      findMany: async ({ where }: { where: { transactionDate: { gte: Date; lte: Date } } }) =>
        h.cog.filter((r) => {
          const t = (r.transactionDate as Date).getTime()
          return t >= where.transactionDate.gte.getTime() && t <= where.transactionDate.lte.getTime()
        }),
    },
  },
}))

import { computeCarveOutOpenPeriodProjection } from "@/lib/contracts/recompute/carve-out"

const cog = (date: string, sku: string, spend: number): Row => ({
  vendorItemNo: sku,
  quantity: 1,
  unitCost: spend,
  extendedPrice: spend,
  transactionDate: new Date(date),
  category: null,
})

const term = {
  id: "t-carve",
  evaluationPeriod: "annual",
  effectiveStart: new Date("2023-06-07"),
  effectiveEnd: new Date("2027-06-07"),
}

const base = {
  contractId: "c1",
  vendorIds: ["v1"],
  facilityIds: ["f1"],
  contractEffectiveDate: new Date("2023-06-07"),
  contractExpirationDate: new Date("2027-06-07"),
  term,
}

beforeEach(() => {
  h.pricing = [
    { id: "p1", vendorItemNo: "SKU-1", carveOutPercent: 0.05, createdAt: new Date("2024-01-01") },
  ]
  h.cog = [
    cog("2026-03-15", "SKU-1", 100_000),
    cog("2026-07-15", "SKU-1", 40_000),
    cog("2026-11-15", "SKU-1", 20_000),
    cog("2026-11-20", "OTHER", 99_000),
  ]
})

describe("computeCarveOutOpenPeriodProjection", () => {
  it("projects only the open window's carved spend, once", async () => {
    const p = await computeCarveOutOpenPeriodProjection({
      ...base,
      asOf: new Date("2026-12-01T12:00:00Z"),
    })
    expect(p).not.toBeNull()
    expect(p!.periodStart.toISOString().slice(0, 10)).toBe("2026-06-01")
    expect(p!.amount).toBeCloseTo((40_000 + 20_000) * 0.05, 6)
  })

  it("returns nothing once the term has ended", async () => {
    const p = await computeCarveOutOpenPeriodProjection({
      ...base,
      contractExpirationDate: new Date("2026-10-13"),
      term: { ...term, effectiveEnd: new Date("2026-10-13") },
      asOf: new Date("2026-12-01T12:00:00Z"),
    })
    expect(p).toBeNull()
  })

  it("returns nothing without carve-out pricing", async () => {
    h.pricing = []
    expect(
      await computeCarveOutOpenPeriodProjection({ ...base, asOf: new Date("2026-12-01T12:00:00Z") }),
    ).toBeNull()
  })
})
