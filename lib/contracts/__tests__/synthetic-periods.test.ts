import { beforeEach, describe, expect, it, vi } from "vitest"

const cogFindMany = vi.fn()
const cogAggregate = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: (...args: unknown[]) => cogFindMany(...args),
      aggregate: (...args: unknown[]) => cogAggregate(...args),
    },
  },
}))

import {
  bucketSpendByMonth,
  computeSyntheticContractPeriods,
  monthSlicesBetween,
  syntheticPeriodRange,
  type PeriodsContract,
} from "@/lib/contracts/synthetic-periods"
import { reportMonthsRange } from "@/lib/reports/date-presets"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

function contract(over: Partial<PeriodsContract> = {}): PeriodsContract {
  return {
    id: "c-1",
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "fac-1",
    effectiveDate: d("2025-01-01"),
    expirationDate: d("2027-12-31"),
    contractFacilities: [{ facilityId: "fac-2" }],
    terms: [],
    ...over,
  } as PeriodsContract
}

beforeEach(() => {
  cogFindMany.mockReset()
  cogAggregate.mockReset()
  cogAggregate.mockResolvedValue({ _sum: { extendedPrice: 0 } })
})

describe("monthSlicesBetween", () => {
  it("clips the first and last month to the range for the rolling 3-month preset", () => {
    const range = reportMonthsRange(3, new Date(2026, 11, 3))
    expect(range).toEqual({ from: "2026-09-03", to: "2026-12-03" })
    const slices = monthSlicesBetween(d(range.from), d(range.to))
    expect(slices.map((s) => s.key)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"])
    expect(slices[0].start).toEqual(d("2026-09-03"))
    expect(slices[3].start).toEqual(d("2026-12-01"))
    expect(slices[3].end).toEqual(d("2026-12-03"))
  })

  it("keeps a partial first month instead of dropping it", () => {
    const slices = monthSlicesBetween(d("2026-09-03"), d("2026-12-03"))
    expect(slices.map((s) => s.key)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"])
    expect(slices[0].start).toEqual(d("2026-09-03"))
    expect(slices[0].end).toEqual(d("2026-09-30"))
  })
})

describe("syntheticPeriodRange", () => {
  it("clamps the report window to the contract dates", () => {
    const r = syntheticPeriodRange(
      contract({ effectiveDate: d("2026-10-15"), expirationDate: d("2026-11-20") }),
      { start: d("2026-09-01"), end: d("2026-12-31") },
    )
    expect(r).toEqual({ start: d("2026-10-15"), end: d("2026-11-20") })
  })

  it("returns null when the window misses the contract entirely", () => {
    expect(
      syntheticPeriodRange(contract({ expirationDate: d("2025-06-30") }), {
        start: d("2026-01-01"),
        end: d("2026-03-31"),
      }),
    ).toBeNull()
  })
})

describe("bucketSpendByMonth", () => {
  it("sums each row into its calendar month and ignores rows outside the slices", () => {
    const slices = monthSlicesBetween(d("2026-10-01"), d("2026-11-30"))
    expect(
      bucketSpendByMonth(slices, [
        { transactionDate: d("2026-10-05"), extendedPrice: 100 },
        { transactionDate: d("2026-10-31"), extendedPrice: 50.5 },
        { transactionDate: d("2026-11-01"), extendedPrice: 25 },
        { transactionDate: d("2026-12-01"), extendedPrice: 999 },
        { transactionDate: null, extendedPrice: 7 },
      ]),
    ).toEqual([150.5, 25])
  })
})

describe("computeSyntheticContractPeriods", () => {
  it("reads only matched spend on this contract across every participating facility", async () => {
    cogFindMany.mockResolvedValue([
      { transactionDate: d("2026-10-10"), extendedPrice: 1_000 },
    ])
    await computeSyntheticContractPeriods(contract(), "fac-1", {
      start: d("2026-10-01"),
      end: d("2026-12-03"),
    })
    const where = cogFindMany.mock.calls[0][0].where
    expect(where.contractId).toBe("c-1")
    expect(where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(where.facilityId).toEqual({ in: ["fac-1", "fac-2"] })
    expect(where.vendorId).toBeUndefined()
    expect(where.transactionDate).toEqual({
      gte: d("2026-10-01"),
      lt: d("2026-12-04"),
    })
  })

  it("emits one row per month in the window, zero-spend months included, newest first", async () => {
    cogFindMany.mockResolvedValue([
      { transactionDate: d("2026-10-10"), extendedPrice: 1_000 },
      { transactionDate: d("2026-12-02"), extendedPrice: 250 },
    ])
    const rows = await computeSyntheticContractPeriods(contract(), "fac-1", {
      start: d("2026-10-01"),
      end: d("2026-12-03"),
    })
    expect(rows.map((r) => [r.periodStart.toISOString().slice(0, 10), r.totalSpend])).toEqual([
      ["2026-12-01", 250],
      ["2026-11-01", 0],
      ["2026-10-01", 1_000],
    ])
    expect(rows[0].periodEnd).toEqual(d("2026-12-03"))
  })

  it("seeds the cumulative tier spend with matched spend before the window", async () => {
    cogFindMany.mockResolvedValue([
      { transactionDate: d("2026-10-10"), extendedPrice: 100 },
    ])
    cogAggregate.mockResolvedValue({ _sum: { extendedPrice: 900 } })
    const rows = await computeSyntheticContractPeriods(
      contract({
        terms: [
          {
            evaluationPeriod: "annual",
            appliesTo: "all_products",
            categories: [],
            tiers: [
              { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
              { tierNumber: 2, spendMin: 1_000, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
            ],
          },
        ] as unknown as PeriodsContract["terms"],
      }),
      "fac-1",
      { start: d("2026-10-01"), end: d("2026-10-31") },
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].tierAchieved).toBe(2)
  })

  it("restarts the tier spend at each annual evaluation period of the term", async () => {
    cogFindMany.mockResolvedValue([
      { transactionDate: d("2025-12-10"), extendedPrice: 600 },
      { transactionDate: d("2026-01-10"), extendedPrice: 300 },
      { transactionDate: d("2026-02-10"), extendedPrice: 800 },
    ])
    cogAggregate.mockResolvedValue({ _sum: { extendedPrice: 5_000 } })
    const rows = await computeSyntheticContractPeriods(
      contract({
        effectiveDate: d("2024-01-01"),
        terms: [
          {
            evaluationPeriod: "annual",
            effectiveStart: d("2024-01-01"),
            appliesTo: "all_products",
            categories: [],
            tiers: [
              { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
              { tierNumber: 2, spendMin: 1_000, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
            ],
          },
        ] as unknown as PeriodsContract["terms"],
      }),
      "fac-1",
      { start: d("2025-12-01"), end: d("2026-02-28") },
    )
    const seed = cogAggregate.mock.calls[0][0] as {
      where: { transactionDate: { gte: Date; lt: Date } }
    }
    expect(seed.where.transactionDate.gte).toEqual(d("2025-01-01"))
    expect(rows.map((r) => r.tierAchieved)).toEqual([2, 1, 2])
  })

  it("starts the evaluation periods at the term's own effective start", async () => {
    cogFindMany.mockResolvedValue([
      { transactionDate: d("2026-06-10"), extendedPrice: 500 },
    ])
    cogAggregate.mockResolvedValue({ _sum: { extendedPrice: 600 } })
    const rows = await computeSyntheticContractPeriods(
      contract({
        effectiveDate: d("2024-01-01"),
        terms: [
          {
            evaluationPeriod: "quarterly",
            effectiveStart: d("2024-02-01"),
            appliesTo: "all_products",
            categories: [],
            tiers: [
              { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
              { tierNumber: 2, spendMin: 1_000, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
            ],
          },
        ] as unknown as PeriodsContract["terms"],
      }),
      "fac-1",
      { start: d("2026-06-01"), end: d("2026-06-30") },
    )
    const seed = cogAggregate.mock.calls[0][0] as {
      where: { transactionDate: { gte: Date; lt: Date } }
    }
    expect(seed.where.transactionDate.gte).toEqual(d("2026-05-01"))
    expect(rows[0].tierAchieved).toBe(2)
  })

  it("still returns a zero-spend row per month of the report window when nothing is matched", async () => {
    cogFindMany.mockResolvedValue([])
    const rows = await computeSyntheticContractPeriods(contract(), "fac-1", {
      start: d("2026-10-01"),
      end: d("2026-12-03"),
    })
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.totalSpend === 0)).toBe(true)
  })

  it("returns nothing without a report window when the contract has no matched spend", async () => {
    cogFindMany.mockResolvedValue([])
    expect(await computeSyntheticContractPeriods(contract(), "fac-1")).toEqual([])
  })
})
