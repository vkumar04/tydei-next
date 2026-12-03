import { describe, it, expect } from "vitest"
import {
  sumCollectedOnRebatesEarnedInWindow,
  sumCollectedRebates,
  sumCollectedRebatesInWindow,
} from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesInWindow } from "@/lib/contracts/rebate-earned-filter"

describe("sumCollectedRebates (canonical Collected aggregate)", () => {
  it("sums rebateCollected across every row when all have a collectionDate", () => {
    const rows = [
      { collectionDate: new Date("2025-01-15"), rebateCollected: 1000 },
      { collectionDate: new Date("2025-04-30"), rebateCollected: 2500.5 },
      { collectionDate: "2025-07-01", rebateCollected: 499.5 },
    ]
    expect(sumCollectedRebates(rows)).toBe(4000)
  })

  it("excludes rows without a collectionDate (mixed case — Charles W1.R)", () => {
    const rows = [
      { collectionDate: new Date("2025-02-01"), rebateCollected: 9711.29 },
      { collectionDate: null, rebateCollected: 90000 },
      { collectionDate: null, rebateCollected: 81017.67 },
      { collectionDate: undefined, rebateCollected: 50000 },
    ]
    expect(sumCollectedRebates(rows)).toBe(9711.29)
  })

  it("returns 0 when no row has a collectionDate", () => {
    const rows = [
      { collectionDate: null, rebateCollected: 1234 },
      { collectionDate: null, rebateCollected: 5678 },
      { collectionDate: null, rebateCollected: "9999.99" },
    ]
    expect(sumCollectedRebates(rows)).toBe(0)
  })
})

describe("sumCollectedOnRebatesEarnedInWindow (collection measured on the earned period set)", () => {
  const today = new Date("2026-12-02T12:00:00Z")
  const ytdStart = new Date("2026-01-01T00:00:00Z")
  const rows = [
    {
      payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
      rebateEarned: 287_408.25,
      collectionDate: new Date("2026-06-15T00:00:00Z"),
      rebateCollected: 287_408.25,
    },
    {
      payPeriodEnd: new Date("2026-03-31T00:00:00Z"),
      rebateEarned: 20_000,
      collectionDate: new Date("2026-05-01T00:00:00Z"),
      rebateCollected: 15_000,
    },
    {
      payPeriodEnd: new Date("2026-06-30T00:00:00Z"),
      rebateEarned: 13_652.03,
      collectionDate: null,
      rebateCollected: 0,
    },
    {
      payPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      rebateEarned: 50_000,
      collectionDate: new Date("2026-11-01T00:00:00Z"),
      rebateCollected: 8_013.26,
    },
  ]

  it("counts only collections against rebates whose pay period ended in the window", () => {
    expect(sumCollectedOnRebatesEarnedInWindow(rows, ytdStart, today)).toBe(15_000)
  })

  it("differs from cash received in the window when a prior-year rebate is paid this year", () => {
    expect(sumCollectedRebatesInWindow(rows, ytdStart, today)).toBeCloseTo(310_421.51, 2)
    expect(sumCollectedOnRebatesEarnedInWindow(rows, ytdStart, today)).toBeLessThan(
      sumCollectedRebatesInWindow(rows, ytdStart, today),
    )
  })

  it("uses the same period set as sumEarnedRebatesInWindow, so the ratio is a share of earned", () => {
    const earned = sumEarnedRebatesInWindow(rows, ytdStart, today)
    const collected = sumCollectedOnRebatesEarnedInWindow(rows, ytdStart, today)
    expect(earned).toBeCloseTo(33_652.03, 2)
    expect(collected / earned).toBeCloseTo(15_000 / 33_652.03, 9)
    expect(sumCollectedRebatesInWindow(rows, ytdStart, today) / earned).toBeGreaterThan(9)
  })

  it("is lifetime-collected over ended periods when the window has no start", () => {
    expect(sumCollectedOnRebatesEarnedInWindow(rows, null, today)).toBeCloseTo(302_408.25, 2)
  })

  it("skips rows without a collectionDate or a pay period end", () => {
    expect(
      sumCollectedOnRebatesEarnedInWindow(
        [
          { payPeriodEnd: null, collectionDate: new Date("2026-02-01T00:00:00Z"), rebateCollected: 10 },
          { payPeriodEnd: new Date("2026-02-28T00:00:00Z"), collectionDate: null, rebateCollected: 20 },
        ],
        ytdStart,
        today,
      ),
    ).toBe(0)
  })
})
