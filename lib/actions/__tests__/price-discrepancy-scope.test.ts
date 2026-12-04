import { describe, it, expect, vi, beforeEach } from "vitest"

type Where = {
  facilityId: string
  matchStatus: { in: string[] }
  savingsAmount?: { lt?: number; gt?: number }
}

let totalCount = 0
let overchargeAgg: { sum: number | null; count: number } = { sum: null, count: 0 }
let underchargeAgg: { sum: number | null; count: number } = { sum: null, count: 0 }
let rowFixtures: Array<Record<string, unknown>> = []

const countMock = vi.fn(async (_args: { where: Where }) => totalCount)

const aggregateMock = vi.fn(async (args: { where: Where }) => {
  const agg = args.where.savingsAmount?.lt != null ? overchargeAgg : underchargeAgg
  return { _sum: { savingsAmount: agg.sum }, _count: { _all: agg.count } }
})

const findManyMock = vi.fn(async (_args: { where: Where; take: number }) =>
  rowFixtures.slice(0, _args.take),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      count: (args: unknown) => countMock(args as never),
      aggregate: (args: unknown) => aggregateMock(args as never),
      findMany: (args: unknown) => findManyMock(args as never),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test", name: "Lighthouse Surgical Center" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import {
  getPriceDiscrepancies,
  getPriceDiscrepancySummary,
} from "@/lib/actions/reports"
import { PRICE_DISCREPANCY_SUPPRESSED_WHERE } from "@/lib/cog/savings"

function cogRow(id: string) {
  return {
    id,
    poNumber: "PO-1",
    vendorName: "Arthrex",
    vendorId: "v-1",
    vendor: { id: "v-1", name: "Arthrex" },
    inventoryDescription: "Screw",
    vendorItemNo: "SKU-1",
    unitCost: 120,
    contractPrice: 100,
    variancePercent: 20,
    quantity: 2,
    extendedPrice: 240,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  countMock.mockImplementation(async () => totalCount)
  findManyMock.mockImplementation(async (args: { where: Where; take: number }) =>
    rowFixtures.slice(0, args.take),
  )
  totalCount = 0
  overchargeAgg = { sum: null, count: 0 }
  underchargeAgg = { sum: null, count: 0 }
  rowFixtures = []
})

describe("getPriceDiscrepancySummary — full-scope totals", () => {
  it("counts every qualifying row, not the 1,500-row sample", async () => {
    totalCount = 4182
    rowFixtures = Array.from({ length: 4182 }, (_, i) => cogRow(`r-${i}`))

    findManyMock.mockImplementation(async (args: { where: Where & { NOT?: unknown }; take: number }) =>
      args.where.NOT ? rowFixtures.slice(0, args.take) : [],
    )

    const rows = await getPriceDiscrepancies("current")
    const summary = await getPriceDiscrepancySummary("current")

    expect(rows).toHaveLength(1500)
    expect(summary.totalDiscrepancies).toBe(4182)
    expect(summary.rowCap).toBe(1500)
    expect(summary.heldRowCap).toBe(500)
    expect(findManyMock.mock.calls[0][0].take).toBe(summary.rowCap)
    expect(findManyMock.mock.calls[1][0].take).toBe(summary.heldRowCap)
  })

  it("breaks ties by id so the priced cut is deterministic", async () => {
    await getPriceDiscrepancies("current")
    const [priced, held] = findManyMock.mock.calls.map(
      ([a]) => a as unknown as { orderBy: unknown[] },
    )
    expect(priced.orderBy.at(-1)).toEqual({ id: "asc" })
    expect(held.orderBy.at(-1)).toEqual({ id: "asc" })
  })

  it("splits the total into priced and held-for-review counts", async () => {
    countMock.mockImplementation(async (args: { where: Where & { savingsAmount?: unknown } }) =>
      "OR" in args.where && args.where.savingsAmount === null ? 1416 : 43992,
    )

    const summary = await getPriceDiscrepancySummary("current")

    expect(summary.totalDiscrepancies).toBe(43992)
    expect(summary.heldForReview).toBe(1416)
    expect(summary.pricedDiscrepancies).toBe(42576)
    expect(countMock.mock.calls[1][0].where).toMatchObject(PRICE_DISCREPANCY_SUPPRESSED_WHERE)
  })

  it("splits overcharge/undercharge by sign and never nets them", async () => {
    totalCount = 900
    overchargeAgg = { sum: -50_000, count: 400 }
    underchargeAgg = { sum: 50_000, count: 300 }

    const summary = await getPriceDiscrepancySummary()

    expect(summary.overcharges).toEqual({ count: 400, amount: 50_000 })
    expect(summary.undercharges).toEqual({ count: 300, amount: 50_000 })
    expect(summary.estimatedSavings).toBe(50_000)
    expect(summary.withoutDollarImpact).toBe(200)
  })

  it("coalesces a null _sum (no matching rows) to zero dollars", async () => {
    totalCount = 3
    overchargeAgg = { sum: null, count: 0 }
    underchargeAgg = { sum: null, count: 0 }

    const summary = await getPriceDiscrepancySummary()

    expect(summary.overcharges).toEqual({ count: 0, amount: 0 })
    expect(summary.undercharges).toEqual({ count: 0, amount: 0 })
    expect(summary.estimatedSavings).toBe(0)
    expect(summary.totalDiscrepancies).toBe(3)
  })

  it("aggregates in one parallel round trip, not N counts", async () => {
    await getPriceDiscrepancySummary()

    expect(countMock).toHaveBeenCalledTimes(2)
    expect(aggregateMock).toHaveBeenCalledTimes(2)
  })

  it("the three facility-wide buckets reconcile to the total count", async () => {
    totalCount = 4182
    overchargeAgg = { sum: -472_173, count: 973 }
    underchargeAgg = { sum: 88_400, count: 209 }

    const summary = await getPriceDiscrepancySummary()

    expect(
      summary.overcharges.count +
        summary.undercharges.count +
        summary.withoutDollarImpact,
    ).toBe(summary.totalDiscrepancies)
    expect(summary.withoutDollarImpact).toBe(3000)
  })

  it("never reports a negative leftover if the three reads race", async () => {
    totalCount = 100
    overchargeAgg = { sum: -1, count: 80 }
    underchargeAgg = { sum: 1, count: 32 }

    const summary = await getPriceDiscrepancySummary()

    expect(summary.withoutDollarImpact).toBe(0)
  })
})

describe("price-discrepancy reads — tenant + filter scope parity", () => {
  it("scopes the count, both aggregates and the row read to the session facility", async () => {
    rowFixtures = [cogRow("r-1")]

    await getPriceDiscrepancies("some-other-facility-id")
    await getPriceDiscrepancySummary("some-other-facility-id")

    const wheres: Where[] = [
      findManyMock.mock.calls[0][0].where,
      countMock.mock.calls[0][0].where,
      ...aggregateMock.mock.calls.map(([args]) => args.where),
    ]
    expect(wheres).toHaveLength(4)
    for (const where of wheres) {
      expect(where.facilityId).toBe("fac-test")
      expect(where.matchStatus.in).toEqual([
        "price_variance",
        "off_contract_item",
      ])
    }
  })

  it("the summary's dollar buckets carry the same filter as the total count", async () => {
    await getPriceDiscrepancySummary()

    const countWhere = countMock.mock.calls[0][0].where
    for (const [args] of aggregateMock.mock.calls) {
      expect(args.where.facilityId).toBe(countWhere.facilityId)
      expect(args.where.matchStatus).toEqual(countWhere.matchStatus)
      expect(args.where.savingsAmount).toBeDefined()
    }
    expect(countWhere.savingsAmount).toBeUndefined()
  })
})

describe("getPriceDiscrepancies — unit-mismatch and exceeds-spend rows", () => {
  it("lists them after the priced rows with no variance %, band or overcharge", async () => {
    const priced = { ...cogRow("r-priced"), savingsAmount: -40 }
    const uom = {
      ...cogRow("r-uom"),
      unitCost: 1200,
      variancePercent: 1100,
      savingsAmount: null,
      savingsSuppressedReason: "uom_mismatch",
      uomMismatch: true,
    }
    findManyMock.mockImplementation(async (args: { where: Where & { NOT?: unknown }; take: number }) =>
      args.where.NOT ? [priced] : [uom],
    )

    const rows = await getPriceDiscrepancies("current")

    expect(rows.map((r) => r.id)).toEqual(["r-priced", "r-uom"])
    const [first, second] = findManyMock.mock.calls.map(
      ([a]) => a as unknown as { where: Record<string, unknown>; take: number },
    )
    expect(first.where.NOT).toEqual(PRICE_DISCREPANCY_SUPPRESSED_WHERE)
    expect(second.where.savingsAmount).toBeNull()
    expect(second.take).toBe(500)
    expect(rows[1]).toMatchObject({
      variancePercent: null,
      varianceBand: null,
      priceDiscrepancyReason: "uom_mismatch",
    })
    expect(rows[0].priceDiscrepancyReason).toBeNull()
    expect(rows[0].variancePercent).toBe(20)
  })

  it("loads held rows under their own cap even when priced rows fill theirs", async () => {
    const priced = Array.from({ length: 1500 }, (_, i) => ({ ...cogRow(`p-${i}`), savingsAmount: -1 }))
    const held = Array.from({ length: 500 }, (_, i) => ({
      ...cogRow(`h-${i}`),
      savingsAmount: null,
      savingsSuppressedReason: "exceeds_spend",
      uomMismatch: false,
    }))
    findManyMock.mockImplementation(async (args: { where: Where & { NOT?: unknown }; take: number }) =>
      (args.where.NOT ? priced : held).slice(0, args.take),
    )

    const rows = await getPriceDiscrepancies("current")

    expect(rows).toHaveLength(2000)
    expect(rows.filter((r) => r.priceDiscrepancyReason === "exceeds_spend")).toHaveLength(500)
  })
})
