import { describe, it, expect } from "vitest"
import {
  bucketRebatesByPeriod,
  reportAsOf,
  withBucketedRebates,
} from "@/lib/reports/rebate-period-buckets"
import { sumEarnedRebatesInWindow } from "@/lib/contracts/rebate-earned-filter"
import { sumCollectedRebatesInWindow } from "@/lib/contracts/rebate-collected-filter"
import {
  buildReportDataRows,
  type ReportDataContract,
} from "@/lib/reports/report-data-core"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const monthly = (year: number, months: number[]) =>
  months.map((m) => ({
    id: `p-${year}-${m}`,
    periodStart: new Date(Date.UTC(year, m - 1, 1)),
    periodEnd: new Date(Date.UTC(year, m, 0)),
  }))

const REBATES = [
  { payPeriodEnd: d("2026-01-31"), rebateEarned: 1_000, collectionDate: d("2026-02-15"), rebateCollected: 900 },
  { payPeriodEnd: d("2026-02-28"), rebateEarned: "2500.50", collectionDate: null, rebateCollected: 0 },
  { payPeriodEnd: d("2026-03-31"), rebateEarned: 3_000, collectionDate: d("2026-03-31"), rebateCollected: 3_000 },
  { payPeriodEnd: d("2026-03-15"), rebateEarned: 125, collectionDate: null, rebateCollected: 0 },
  { payPeriodEnd: d("2025-12-31"), rebateEarned: 7_777, collectionDate: d("2026-01-10"), rebateCollected: 7_777 },
  { payPeriodEnd: d("2026-06-30"), rebateEarned: 50_000, collectionDate: null, rebateCollected: 0 },
  { payPeriodEnd: null, rebateEarned: 999, collectionDate: null, rebateCollected: 0 },
]

describe("bucketRebatesByPeriod", () => {
  it("assigns earned by payPeriodEnd and collected by collectionDate", () => {
    const buckets = bucketRebatesByPeriod(REBATES, monthly(2026, [1, 2, 3]), d("2026-12-01"))
    expect(buckets).toEqual([
      { rebateEarned: 1_000, rebateCollected: 7_777 },
      { rebateEarned: 2_500.5, rebateCollected: 900 },
      { rebateEarned: 3_125, rebateCollected: 3_000 },
    ])
  })

  it("never counts a rebate whose pay period has not closed as of asOf", () => {
    const [jun] = bucketRebatesByPeriod(REBATES, monthly(2026, [6]), d("2026-06-15"))
    expect(jun.rebateEarned).toBe(0)
    const [junLater] = bucketRebatesByPeriod(REBATES, monthly(2026, [6]), d("2026-07-01"))
    expect(junLater.rebateEarned).toBe(50_000)
  })

  it("includes a rebate stamped later in the period's final day", () => {
    const [jan] = bucketRebatesByPeriod(
      [{ payPeriodEnd: "2026-01-31T18:00:00Z", rebateEarned: 10, collectionDate: null, rebateCollected: 0 }],
      monthly(2026, [1]),
      d("2026-12-01"),
    )
    expect(jan.rebateEarned).toBe(10)
  })

  it("does not double count when periods overlap", () => {
    const overlapping = [
      { periodStart: d("2026-01-01"), periodEnd: d("2026-03-31") },
      { periodStart: d("2026-03-01"), periodEnd: d("2026-03-31") },
    ]
    const buckets = bucketRebatesByPeriod(REBATES, overlapping, d("2026-12-01"))
    const total = buckets.reduce((s, b) => s + b.rebateEarned, 0)
    expect(total).toBe(sumEarnedRebatesInWindow(REBATES, d("2026-01-01"), d("2026-03-31")))
  })

  it("parity: period-row earned sums to the canonical earned for the same window", () => {
    const periods = monthly(2026, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    for (const asOf of [d("2026-03-20"), d("2026-07-01"), d("2026-12-31")]) {
      const buckets = bucketRebatesByPeriod(REBATES, periods, asOf)
      const earned = buckets.reduce((s, b) => s + b.rebateEarned, 0)
      const collected = buckets.reduce((s, b) => s + b.rebateCollected, 0)
      expect(earned).toBeCloseTo(sumEarnedRebatesInWindow(REBATES, d("2026-01-01"), asOf), 6)
      expect(collected).toBeCloseTo(
        sumCollectedRebatesInWindow(REBATES, d("2026-01-01"), new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999))),
        6,
      )
    }
  })

  it("withBucketedRebates overrides any rollup values on the rows", () => {
    const rows = monthly(2026, [1]).map((p) => ({ ...p, totalSpend: 5, rebateEarned: 123_456, rebateCollected: 99 }))
    const [row] = withBucketedRebates(rows, REBATES, d("2026-12-01"))
    expect(row).toMatchObject({ totalSpend: 5, rebateEarned: 1_000, rebateCollected: 7_777 })
  })

  it("reportAsOf clamps a future window end to now", () => {
    const now = d("2026-12-01")
    expect(reportAsOf(d("2026-12-31"), now)).toEqual(now)
    expect(reportAsOf(d("2026-06-30"), now)).toEqual(d("2026-06-30"))
    expect(reportAsOf(null, now)).toEqual(now)
  })
})

function contractFixture(overrides: Partial<ReportDataContract> = {}): ReportDataContract {
  return {
    id: "c-1",
    name: "Arthrex Usage",
    contractNumber: "ARX-001",
    contractType: "usage",
    effectiveDate: d("2025-01-01"),
    expirationDate: d("2028-12-31"),
    totalValue: 1_000_000,
    vendor: { id: "v-1", name: "Arthrex" },
    periods: monthly(2026, [1, 2, 3]).map((p, i) => ({
      ...p,
      totalSpend: 10_000 * (i + 1),
      totalVolume: i,
      rebateEarned: 88_888,
      rebateCollected: 77_777,
      paymentExpected: 0,
      paymentActual: 0,
      tierAchieved: 1,
    })),
    rebates: REBATES.filter((r) => r.payPeriodEnd !== null).map((r) => ({
      ...r,
      payPeriodEnd: r.payPeriodEnd as Date,
    })),
    ...overrides,
  }
}

describe("buildReportDataRows per-period earned/collected", () => {
  const windowStart = d("2026-01-01")
  const windowEnd = d("2026-03-31")
  const noop = async () => null

  it("fills persisted period rows from Rebate rows, not ContractPeriod rollups", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture()],
      windowStart,
      windowEnd,
      computeSynthetic: noop,
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    expect(row.periods.map((p) => p.rebateEarned)).toEqual([1_000, 2_500.5, 3_125])
    const collectedSum = row.periods.reduce((s, p) => s + p.rebateCollected, 0)
    expect(collectedSum).toBeCloseTo(row.rebateCollectedCanonical, 6)
    expect(row.rebateEarnedCanonical - row.rebateCollectedCanonical).toBeCloseTo(
      row.rebateOutstandingCanonical,
      6,
    )
    expect(row.periods.map((p) => p.totalSpend)).toEqual([10_000, 20_000, 30_000])
    const earnedSum = row.periods.reduce((s, p) => s + p.rebateEarned, 0)
    expect(earnedSum).toBe(sumEarnedRebatesInWindow(contractFixture().rebates, windowStart, windowEnd))
  })

  it("shows $0 per period when a contract has rollups but no Rebate rows", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture({ rebates: [] })],
      windowStart,
      windowEnd,
      computeSynthetic: noop,
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    expect(row.periods.every((p) => p.rebateEarned === 0 && p.rebateCollected === 0)).toBe(true)
    expect(row.rebateEarnedCanonical).toBe(0)
    expect(row.rebateCollectedCanonical).toBe(0)
  })

  it("drops engine-computed earned on synthetic rows and buckets Rebate rows instead", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture({ periods: [] })],
      windowStart,
      windowEnd,
      computeSynthetic: async () =>
        monthly(2026, [1, 2, 3]).map((p) => ({
          ...p,
          totalSpend: 40_000,
          rebateEarned: 123_456,
          tierAchieved: 2,
        })),
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    expect(row.periods.map((p) => p.rebateEarned)).toEqual([1_000, 2_500.5, 3_125])
    expect(row.periods.map((p) => p.totalSpend)).toEqual([40_000, 40_000, 40_000])
  })

  it("does not treat future-dated rebates as earned when the window end is in the future", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture()],
      windowStart: d("2026-01-01"),
      windowEnd: d("2026-12-31"),
      computeSynthetic: noop,
      resolveCapital: noop,
      now: d("2026-05-01"),
    })
    expect(row.rebateEarnedCanonical).toBe(1_000 + 2_500.5 + 3_000 + 125)
  })

  it("scopes header earned, collected and outstanding to the report range so they match the period rows", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture()],
      windowStart,
      windowEnd,
      computeSynthetic: noop,
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    const earnedRows = row.periods.reduce((s, p) => s + p.rebateEarned, 0)
    const collectedRows = row.periods.reduce((s, p) => s + p.rebateCollected, 0)
    expect(row.rebateEarnedCanonical).toBe(earnedRows)
    expect(row.rebateCollectedCanonical).toBe(collectedRows)
    expect(row.rebateOutstandingCanonical).toBeCloseTo(6_625.5 - 3_900, 6)
  })

  it("keeps header equal to the rows when rebates fall in months with no matched spend", async () => {
    const [row] = await buildReportDataRows({
      contracts: [contractFixture({ periods: [], expirationDate: d("2026-01-31") })],
      windowStart,
      windowEnd,
      computeSynthetic: async () =>
        monthly(2026, [1, 2, 3]).map((p) => ({ ...p, totalSpend: 0, rebateEarned: 0, tierAchieved: null })),
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    const earned = row.periods.reduce((s, p) => s + p.rebateEarned, 0)
    const collected = row.periods.reduce((s, p) => s + p.rebateCollected, 0)
    expect(earned).toBeCloseTo(row.rebateEarnedCanonical, 6)
    expect(collected).toBeCloseTo(row.rebateCollectedCanonical, 6)
    expect(row.rebateEarnedCanonical).toBeGreaterThan(0)
  })

  it("takes spend from matched synthetic rows and payments from stored periods", async () => {
    const [row] = await buildReportDataRows({
      contracts: [
        contractFixture({
          periods: monthly(2026, [2]).map((p) => ({
            ...p,
            totalSpend: 999_999,
            totalVolume: 4,
            rebateEarned: 0,
            rebateCollected: 0,
            paymentExpected: 50,
            paymentActual: 40,
            tierAchieved: 1,
          })),
        }),
      ],
      windowStart,
      windowEnd,
      computeSynthetic: async () =>
        monthly(2026, [1, 2, 3]).map((p) => ({ ...p, totalSpend: 100, rebateEarned: 0, tierAchieved: 1 })),
      resolveCapital: noop,
      now: d("2026-12-01"),
    })
    expect(row.periods.map((p) => p.totalSpend)).toEqual([100, 100, 100])
    expect(row.periods.map((p) => p.paymentActual)).toEqual([0, 40, 0])
    expect(row.periods.map((p) => p.totalVolume)).toEqual([0, 4, 0])
    expect(row.marginCanonical).toBeCloseTo(row.rebateEarnedCanonical - 40, 6)
  })
})
