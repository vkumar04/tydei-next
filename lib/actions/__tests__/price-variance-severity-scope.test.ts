import { describe, it, expect, vi, beforeEach } from "vitest"

type NumericFilter = {
  gt?: number
  gte?: number
  lt?: number
  lte?: number
}

type Where = {
  facilityId: string
  matchStatus: { in: string[] }
  savingsAmount?: NumericFilter | null
  variancePercent?: NumericFilter | null
  OR?: { variancePercent: NumericFilter }[]
  NOT?: unknown
}

type CountArgs = { where: Where }
type AggregateArgs = { where: Where }
type GroupByArgs = {
  by: string[]
  where: Where
  _sum?: { savingsAmount: boolean }
  _count?: { _all: boolean }
}
type FindManyArgs = {
  where: Where
  take: number
  orderBy: { savingsAmount: "asc" | "desc" }
}

let counts: Array<number> = []
let aggregates: Array<{ sum: number | null; count: number }> = []
let groups: Array<
  Array<{
    vendorId: string | null
    _sum?: { savingsAmount: number | null }
    _count: { _all: number }
  }>
> = []
let findManyRows: Array<Array<Record<string, unknown>>> = []

const countMock = vi.fn(async (_args: CountArgs) => counts.shift() ?? 0)
const aggregateMock = vi.fn(async (_args: AggregateArgs) => {
  const next = aggregates.shift() ?? { sum: null, count: 0 }
  return { _sum: { savingsAmount: next.sum }, _count: { _all: next.count } }
})
const groupByMock = vi.fn(async (_args: GroupByArgs) => groups.shift() ?? [])
const findManyMock = vi.fn(async (_args: FindManyArgs) => findManyRows.shift() ?? [])
const vendorFindManyMock = vi.fn(
  async (_args: { where: { id: { in: string[] } } }) => [
    { id: "v-1", name: "Arthrex" },
    { id: "v-2", name: "Stryker" },
  ],
)

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      count: (args: unknown) => countMock(args as CountArgs),
      aggregate: (args: unknown) => aggregateMock(args as AggregateArgs),
      groupBy: (args: unknown) => groupByMock(args as GroupByArgs),
      findMany: (args: unknown) => findManyMock(args as FindManyArgs),
    },
    vendor: {
      findMany: (args: unknown) =>
        vendorFindManyMock(args as { where: { id: { in: string[] } } }),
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

import { getPriceVarianceSeverityBreakdown } from "@/lib/actions/reports"
import { PRICE_VARIANCE_THRESHOLD } from "@/lib/contracts/match"
import { PRICE_DISCREPANCY_SUPPRESSED_WHERE } from "@/lib/cog/savings"

function seedProductionSnapshot() {
  counts = [44_812, 0, 2_435, 3_346]
  aggregates = [
    { sum: null, count: 0 },
    { sum: null, count: 0 },
    { sum: -5_684.33, count: 23 },
    { sum: 65_662.18, count: 2_412 },
    { sum: -1_901_306.94, count: 2_392 },
    { sum: 4_176_877.37, count: 755 },
  ]
  groups = [
    [
      { vendorId: "v-1", _sum: { savingsAmount: -1_500_000 }, _count: { _all: 1_800 } },
      { vendorId: "v-2", _sum: { savingsAmount: -406_991.27 }, _count: { _all: 615 } },
    ],
    [
      { vendorId: "v-1", _sum: { savingsAmount: 3_000_000 }, _count: { _all: 2_000 } },
      { vendorId: "v-2", _sum: { savingsAmount: 1_242_539.55 }, _count: { _all: 1_167 } },
    ],
    [
      { vendorId: "v-1", _count: { _all: 30_000 } },
      { vendorId: "v-2", _count: { _all: 14_812 } },
    ],
    [
      { vendorId: "v-1", _count: { _all: 2_000 } },
      { vendorId: "v-2", _count: { _all: 1_346 } },
    ],
  ]
  findManyRows = [[], []]
}

beforeEach(() => {
  vi.clearAllMocks()
  counts = []
  aggregates = []
  groups = []
  findManyRows = []
})

describe("getPriceVarianceSeverityBreakdown — full-scope severity bands", () => {
  it("reports every banded line, not the 1,500 the row sample would have held", async () => {
    seedProductionSnapshot()

    const breakdown = await getPriceVarianceSeverityBreakdown("current")

    expect(breakdown.bands.major.lines).toBe(3_346)
    expect(breakdown.bands.moderate.lines).toBe(2_435)
    expect(breakdown.bands.minor.lines).toBe(0)
    expect(breakdown.totalLines).toBe(44_812)
    expect(findManyMock.mock.calls.every(([args]) => args.take === 25)).toBe(true)
  })

  it("splits each band by direction and never nets the two", async () => {
    seedProductionSnapshot()

    const { bands } = await getPriceVarianceSeverityBreakdown()

    expect(bands.major.overchargeTotal).toBeCloseTo(1_901_306.94, 2)
    expect(bands.major.underchargeTotal).toBeCloseTo(4_176_877.37, 2)
    expect(bands.major.overchargeLines).toBe(2_392)
    expect(bands.major.underchargeLines).toBe(755)
    expect(bands.moderate.overchargeTotal).toBeCloseTo(5_684.33, 2)
    expect(bands.moderate.underchargeTotal).toBeCloseTo(65_662.18, 2)
  })

  it("reconciles each band's two dollar buckets against its line count", async () => {
    seedProductionSnapshot()

    const { bands } = await getPriceVarianceSeverityBreakdown()

    expect(bands.major.withoutDollarImpact).toBe(199)
    expect(
      bands.major.overchargeLines +
        bands.major.underchargeLines +
        bands.major.withoutDollarImpact,
    ).toBe(bands.major.lines)
  })

  it("counts off-contract lines rather than letting them vanish", async () => {
    seedProductionSnapshot()

    const breakdown = await getPriceVarianceSeverityBreakdown()

    expect(breakdown.unbandedLines).toBe(39_031)
    expect(
      breakdown.bands.minor.lines +
        breakdown.bands.moderate.lines +
        breakdown.bands.major.lines +
        breakdown.unbandedLines,
    ).toBe(breakdown.totalLines)
  })

  it("coalesces a null _sum (empty band) to zero dollars, never NaN or -0", async () => {
    counts = [3, 3, 0, 0]
    aggregates = Array.from({ length: 6 }, () => ({ sum: null, count: 0 }))
    groups = [[], [], [], []]
    findManyRows = [[], []]

    const { bands } = await getPriceVarianceSeverityBreakdown()

    expect(bands.minor.overchargeTotal).toBe(0)
    expect(Object.is(bands.minor.overchargeTotal, -0)).toBe(false)
    expect(bands.minor.underchargeTotal).toBe(0)
    expect(bands.major.withoutDollarImpact).toBe(0)
  })

  it("never reports a negative leftover if the reads race", async () => {
    counts = [100, 0, 0, 40]
    aggregates = [
      { sum: null, count: 0 },
      { sum: null, count: 0 },
      { sum: null, count: 0 },
      { sum: null, count: 0 },
      { sum: -1, count: 30 },
      { sum: 1, count: 25 },
    ]
    groups = [[], [], [], []]
    findManyRows = [[], []]

    const { bands, unbandedLines } = await getPriceVarianceSeverityBreakdown()

    expect(bands.major.withoutDollarImpact).toBe(0)
    expect(unbandedLines).toBe(60)
  })
})

describe("getPriceVarianceSeverityBreakdown — band predicates", () => {
  async function bandWheres() {
    counts = [0, 0, 0, 0]
    aggregates = Array.from({ length: 6 }, () => ({ sum: null, count: 0 }))
    groups = [[], [], [], []]
    findManyRows = [[], []]
    await getPriceVarianceSeverityBreakdown()
    return countMock.mock.calls.slice(1).map(([args]) => args.where)
  }

  it("bands on ABSOLUTE variance, so a −12% discount is as major as +12%", async () => {
    const [, , major] = await bandWheres()
    expect(major.OR).toEqual([
      { variancePercent: { gte: 10 } },
      { variancePercent: { lte: -10 } },
    ])
  })

  it("puts the minor edge exactly where the matcher puts on-contract", async () => {
    const [minor] = await bandWheres()
    expect(PRICE_VARIANCE_THRESHOLD).toBe(2)
    expect(minor.variancePercent).toEqual({
      gt: -PRICE_VARIANCE_THRESHOLD,
      lt: PRICE_VARIANCE_THRESHOLD,
    })
  })

  it("keeps unit-mismatch and exceeds-spend lines out of every band", async () => {
    const wheres = await bandWheres()
    expect(wheres).toHaveLength(3)
    for (const where of wheres) {
      expect(where.NOT).toEqual(PRICE_DISCREPANCY_SUPPRESSED_WHERE)
    }
    expect(PRICE_DISCREPANCY_SUPPRESSED_WHERE).toEqual({
      savingsAmount: null,
      OR: [
        { savingsSuppressedReason: { in: ["uom_mismatch", "exceeds_spend"] } },
        { uomMismatch: true },
      ],
    })
  })

  it("matches the thresholds the cards are labelled with", async () => {
    const [minor, moderate, major] = await bandWheres()
    expect(minor.variancePercent).toEqual({ gt: -2, lt: 2 })
    expect(moderate.OR).toEqual([
      { variancePercent: { gte: 2, lt: 10 } },
      { variancePercent: { gt: -10, lte: -2 } },
    ])
    expect(major.OR?.[0]).toEqual({ variancePercent: { gte: 10 } })
  })
})

describe("getPriceVarianceSeverityBreakdown — vendor totals + drill-down", () => {
  it("aggregates vendors over the full set, and never nets a vendor's two directions", async () => {
    seedProductionSnapshot()

    const { vendors } = await getPriceVarianceSeverityBreakdown()

    expect(vendors).toHaveLength(2)
    const [first] = vendors
    expect(first.vendorName).toBe("Arthrex")
    expect(first.overchargeTotal).toBe(1_500_000)
    expect(first.underchargeTotal).toBe(3_000_000)
    expect(first.lines).toBe(30_000)
    expect(first.majorLines).toBe(2_000)
    expect(vendors.map((v) => v.vendorName)).toEqual(["Arthrex", "Stryker"])
  })

  it("the vendor buckets and the band buckets are two partitions of the same dollars", async () => {
    seedProductionSnapshot()

    const { vendors, bands } = await getPriceVarianceSeverityBreakdown()

    const vendorOver = vendors.reduce((s, v) => s + v.overchargeTotal, 0)
    const vendorUnder = vendors.reduce((s, v) => s + v.underchargeTotal, 0)
    const bandOver =
      bands.minor.overchargeTotal +
      bands.moderate.overchargeTotal +
      bands.major.overchargeTotal
    const bandUnder =
      bands.minor.underchargeTotal +
      bands.moderate.underchargeTotal +
      bands.major.underchargeTotal
    expect(vendorOver).toBeCloseTo(bandOver, 2)
    expect(vendorUnder).toBeCloseTo(bandUnder, 2)
  })

  it("keeps unlinked-vendor rows in one bucket instead of dropping them", async () => {
    counts = [5, 0, 0, 5]
    aggregates = Array.from({ length: 6 }, () => ({ sum: null, count: 0 }))
    groups = [
      [{ vendorId: null, _sum: { savingsAmount: -900 }, _count: { _all: 5 } }],
      [],
      [{ vendorId: null, _count: { _all: 5 } }],
      [{ vendorId: null, _count: { _all: 5 } }],
    ]
    findManyRows = [[], []]

    const { vendors } = await getPriceVarianceSeverityBreakdown()

    expect(vendors).toHaveLength(1)
    expect(vendors[0].vendorName).toBe("Unknown vendor")
    expect(vendors[0].overchargeTotal).toBe(900)
    expect(vendorFindManyMock).not.toHaveBeenCalled()
  })

  it("ranks the drill-down by ABSOLUTE impact across both directions", async () => {
    counts = [4, 0, 0, 4]
    aggregates = Array.from({ length: 6 }, () => ({ sum: null, count: 0 }))
    groups = [[], [], [], []]
    findManyRows = [
      [
        {
          id: "over-1",
          poNumber: "PO-1",
          vendorId: "v-1",
          vendorName: "Arthrex",
          inventoryDescription: "Screw",
          vendorItemNo: "SKU-1",
          variancePercent: 40,
          savingsAmount: -12_000,
        },
      ],
      [
        {
          id: "under-1",
          poNumber: "PO-2",
          vendorId: "v-2",
          vendorName: "Stryker",
          inventoryDescription: "Plate",
          vendorItemNo: null,
          variancePercent: -55,
          savingsAmount: 90_000,
        },
      ],
    ]

    const { majorLineSample, majorLineSampleSize } =
      await getPriceVarianceSeverityBreakdown()

    expect(majorLineSample.map((r) => r.id)).toEqual(["under-1", "over-1"])
    expect(majorLineSample[0].dollarImpact).toBe(-90_000)
    expect(majorLineSample[1].dollarImpact).toBe(12_000)
    expect(majorLineSampleSize).toBe(25)

    const orders = findManyMock.mock.calls.map(([args]) => args.orderBy)
    expect(orders).toEqual([
      { savingsAmount: "asc" },
      { savingsAmount: "desc" },
    ])
    for (const [args] of findManyMock.mock.calls) {
      expect(args.take).toBe(majorLineSampleSize)
    }
  })
})

describe("getPriceVarianceSeverityBreakdown — tenant + filter scope", () => {
  it("scopes every read to the session facility and the discrepancy filter", async () => {
    seedProductionSnapshot()

    await getPriceVarianceSeverityBreakdown("some-other-facility-id")

    const wheres: Where[] = [
      ...countMock.mock.calls.map(([args]) => args.where),
      ...aggregateMock.mock.calls.map(([args]) => args.where),
      ...groupByMock.mock.calls.map(([args]) => args.where),
      ...findManyMock.mock.calls.map(([args]) => args.where),
    ]
    expect(wheres).toHaveLength(16)
    for (const where of wheres) {
      expect(where.facilityId).toBe("fac-test")
      expect(where.matchStatus.in).toEqual([
        "price_variance",
        "off_contract_item",
      ])
    }
  })

  it("issues one parallel batch, not a query per band-and-vendor", async () => {
    seedProductionSnapshot()

    await getPriceVarianceSeverityBreakdown()

    expect(countMock).toHaveBeenCalledTimes(4)
    expect(aggregateMock).toHaveBeenCalledTimes(6)
    expect(groupByMock).toHaveBeenCalledTimes(4)
    expect(findManyMock).toHaveBeenCalledTimes(2)
    expect(vendorFindManyMock).toHaveBeenCalledTimes(1)
    expect(vendorFindManyMock.mock.calls[0][0].where.id.in).toEqual([
      "v-1",
      "v-2",
    ])
  })

  it("groups vendors by id alone — a vendor spelled two ways stays one row", async () => {
    seedProductionSnapshot()

    await getPriceVarianceSeverityBreakdown()

    for (const [args] of groupByMock.mock.calls) {
      expect(args.by).toEqual(["vendorId"])
    }
  })
})
