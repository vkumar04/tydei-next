import { beforeEach, describe, expect, it, vi } from "vitest"

type Row = {
  facilityId: string
  vendorId: string | null
  category: string
  transactionDate: Date
  extendedPrice: number
  quantity: number
  vendorItemNo: string | null
}

const rows: Row[] = [
  { facilityId: "fac-a", vendorId: "v-1", category: "Knees", transactionDate: new Date("2026-10-05T00:00:00Z"), extendedPrice: 40_000, quantity: 4, vendorItemNo: "K1" },
  { facilityId: "fac-b", vendorId: "v-2", category: "knees", transactionDate: new Date("2026-10-20T00:00:00Z"), extendedPrice: 15_000, quantity: 1, vendorItemNo: "K2" },
  { facilityId: "fac-a", vendorId: "v-9", category: "KNEES", transactionDate: new Date("2026-11-01T00:00:00Z"), extendedPrice: 45_000, quantity: 3, vendorItemNo: "X1" },
  { facilityId: "fac-a", vendorId: "v-1", category: "Hips", transactionDate: new Date("2026-10-10T00:00:00Z"), extendedPrice: 99_000, quantity: 9, vendorItemNo: "H1" },
  { facilityId: "fac-a", vendorId: "v-1", category: "Knees", transactionDate: new Date("2026-09-30T00:00:00Z"), extendedPrice: 77_000, quantity: 7, vendorItemNo: "K1" },
  { facilityId: "fac-z", vendorId: "v-1", category: "Knees", transactionDate: new Date("2026-10-15T00:00:00Z"), extendedPrice: 66_000, quantity: 6, vendorItemNo: "K1" },
]

type Where = {
  facilityId?: string | { in: string[] }
  vendorId?: { in: string[] }
  category?: { in: string[] }
  transactionDate?: { gte: Date; lte: Date }
  contractId?: string
}

function matches(row: Row, where: Where): boolean {
  if (typeof where.facilityId === "string" && row.facilityId !== where.facilityId) return false
  if (typeof where.facilityId === "object" && !where.facilityId.in.includes(row.facilityId)) return false
  if (where.vendorId && !where.vendorId.in.includes(row.vendorId ?? "")) return false
  if (where.category && !where.category.in.includes(row.category)) return false
  if (where.transactionDate) {
    const t = row.transactionDate.getTime()
    if (t < where.transactionDate.gte.getTime() || t > where.transactionDate.lte.getTime()) return false
  }
  return true
}

const { findManyMock, aggregateMock } = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  aggregateMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { cOGRecord: { findMany: findManyMock, aggregate: aggregateMock } },
}))

vi.mock("@/lib/contracts/cog-category-universe", () => ({
  facilityCogCategoryUniverse: vi.fn(async () => ["Knees", "knees", "KNEES", "Hips"]),
}))

import {
  computePerPeriodMarketShare,
  computeWindowMarketShare,
} from "@/lib/contracts/recompute/threshold"

beforeEach(() => {
  findManyMock.mockReset()
  aggregateMock.mockReset()
  findManyMock.mockImplementation(async ({ where }: { where: Where }) => rows.filter((r) => matches(r, where)))
  aggregateMock.mockImplementation(async ({ where }: { where: Where }) => ({
    _sum: { extendedPrice: rows.filter((r) => matches(r, where)).reduce((s, r) => s + r.extendedPrice, 0) },
  }))
})

describe("computeWindowMarketShare", () => {
  const input = {
    facilityId: ["fac-a", "fac-b"],
    vendorIds: ["v-1", "v-2"],
    scopedCategoryNames: ["Knees"],
    periodStart: new Date("2026-10-01T00:00:00Z"),
    periodEnd: new Date("2026-12-31T23:59:59.999Z"),
  }

  it("matches the canonical per-period share for the same window", async () => {
    const [canonical] = await computePerPeriodMarketShare({
      facilityId: input.facilityId,
      vendorIds: input.vendorIds,
      scopedCategoryNames: input.scopedCategoryNames,
      windows: [{ periodStart: input.periodStart, periodEnd: input.periodEnd }],
    })
    const share = await computeWindowMarketShare(input)

    expect(canonical!.share).toBeCloseTo(55, 9)
    expect(share).toBeCloseTo(canonical!.share, 9)
  })

  it("filters COG with exactly the canonical vendor and market where clauses", async () => {
    await computePerPeriodMarketShare({
      facilityId: input.facilityId,
      vendorIds: input.vendorIds,
      scopedCategoryNames: input.scopedCategoryNames,
      windows: [{ periodStart: input.periodStart, periodEnd: input.periodEnd }],
    })
    await computeWindowMarketShare(input)

    const listWheres = findManyMock.mock.calls.slice(0, 2).map(([arg]) => arg.where)
    const aggregateWheres = aggregateMock.mock.calls.map(([arg]) => arg.where)
    expect(aggregateWheres).toEqual(listWheres)
  })

  it("is 0 when the window has no category spend, as the canonical share is", async () => {
    const empty = { ...input, periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd: new Date("2027-03-31T00:00:00Z") }
    const [canonical] = await computePerPeriodMarketShare({
      facilityId: empty.facilityId,
      vendorIds: empty.vendorIds,
      scopedCategoryNames: empty.scopedCategoryNames,
      windows: [{ periodStart: empty.periodStart, periodEnd: empty.periodEnd }],
    })
    expect(await computeWindowMarketShare(empty)).toBe(0)
    expect(canonical!.share).toBe(0)
  })
})
