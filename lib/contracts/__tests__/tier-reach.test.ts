import { describe, it, expect } from "vitest"
import {
  MS_PER_DAY,
  STALE_SPEND_DATA_DAYS,
  minElapsedDaysToJudgeReach,
  tierReach,
  tierReachClock,
  tierReachFromDays,
} from "@/lib/contracts/tier-reach"

const window = {
  start: new Date("2026-01-01T00:00:00.000Z"),
  end: new Date("2026-12-31T23:59:59.999Z"),
}

describe("minElapsedDaysToJudgeReach", () => {
  it.each([
    [365, 30],
    [366, 30],
    [182, 30],
    [120, 30],
    [91, 22.75],
    [60, 15],
    [30, 7.5],
    [28, 7],
    [10, 7],
    [5, 5],
  ])("a %d-day window is judgeable after %d days", (periodDays, expected) => {
    expect(minElapsedDaysToJudgeReach(periodDays)).toBeCloseTo(expected, 9)
  })

  it("never waits longer than the window itself", () => {
    for (const days of [1, 3, 6.5, 7]) expect(minElapsedDaysToJudgeReach(days)).toBe(days)
  })
})

describe("tierReachFromDays", () => {
  const base = { spent: 30_000, spendGap: 10_000, daysRemaining: 300, daysSinceData: 0 }

  it("an annual window is judgeable from day 30, not day 91", () => {
    expect(tierReachFromDays({ ...base, daysElapsed: 29.9, daysRemaining: 335.1 }).judgeable).toBe(false)
    expect(tierReachFromDays({ ...base, daysElapsed: 30, daysRemaining: 335 }).judgeable).toBe(true)
  })

  it("names why reach is not judged", () => {
    expect(tierReachFromDays({ ...base, daysElapsed: 3 }).unjudgeableReason).toBe("too_early")
    expect(tierReachFromDays({ ...base, daysElapsed: 60, daysSinceData: STALE_SPEND_DATA_DAYS + 1 }).unjudgeableReason).toBe("data_stale")
    expect(tierReachFromDays({ ...base, daysElapsed: 60, daysSinceData: STALE_SPEND_DATA_DAYS }).unjudgeableReason).toBeNull()
  })

  it("prefers the stale-data reason when both apply", () => {
    expect(tierReachFromDays({ ...base, daysElapsed: 0, daysSinceData: 20 }).unjudgeableReason).toBe("data_stale")
    expect(tierReachFromDays({ ...base, daysElapsed: 0, daysSinceData: null }).unjudgeableReason).toBe("data_stale")
  })
})

describe("tierReachClock", () => {
  it("runs elapsed days to the end of the newest feed day and remaining days from there", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-03-01T00:00:00Z"), latestFeedDate: "2026-02-19T00:00:00.000Z" })
    expect(clock.daysElapsed).toBe(50)
    expect(clock.daysSinceData).toBe(10)
    expect(clock.daysElapsed + clock.daysRemaining).toBeCloseTo((window.end.getTime() - window.start.getTime()) / MS_PER_DAY, 9)
  })

  it("never runs the clock past today, and data age is never negative", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-03-01T00:00:00Z"), latestFeedDate: "2026-03-20T00:00:00.000Z" })
    expect(clock.daysElapsed).toBe(59)
    expect(clock.daysSinceData).toBe(0)
  })

  it("has no days remaining once the window has ended, whatever the feed date", () => {
    const clock = tierReachClock({ window, asOf: new Date("2027-01-05T00:00:00Z"), latestFeedDate: "2026-12-26T00:00:00.000Z" })
    expect(clock.daysRemaining).toBe(0)
    expect(clock.daysElapsed).toBeCloseTo((window.end.getTime() - window.start.getTime()) / MS_PER_DAY, 9)
  })

  it("has no data age when the facilities have imported nothing", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-01-11T00:00:00Z"), latestFeedDate: null })
    expect(clock.daysElapsed).toBe(10)
    expect(clock.daysSinceData).toBeNull()
  })
})

describe("tierReach", () => {
  const quarter = { start: new Date("2026-10-01T00:00:00.000Z"), end: new Date("2026-12-31T23:59:59.999Z") }

  it("judges a dormant window when the facility feed is current", () => {
    const reach = tierReach({
      spent: 0,
      spendGap: 100_000,
      window: quarter,
      asOf: new Date("2026-12-24T00:00:00Z"),
      latestFeedDate: "2026-12-22T00:00:00.000Z",
    })
    expect(reach.daysElapsed).toBe(83)
    expect(reach.judgeable).toBe(true)
    expect(reach.reachable).toBe(false)
  })

  it("is not judgeable once the facilities' whole feed is older than 14 days", () => {
    const asOf = new Date("2026-03-01T00:00:00Z")
    const stale = tierReach({ spent: 50_000, spendGap: 100_000, window, asOf, latestFeedDate: "2026-02-14T00:00:00.000Z" })
    const edge = tierReach({ spent: 50_000, spendGap: 100_000, window, asOf, latestFeedDate: "2026-02-15T00:00:00.000Z" })
    expect(stale.unjudgeableReason).toBe("data_stale")
    expect(edge.unjudgeableReason).toBeNull()
  })

  it("waits for data when the facilities have no COG rows at all", () => {
    const reach = tierReach({ spent: 0, spendGap: 100_000, window, asOf: new Date("2026-06-01T00:00:00Z"), latestFeedDate: null })
    expect(reach.unjudgeableReason).toBe("data_stale")
  })

  it("paces a lagging feed over the days it covers, not as if the unimported days had no spend", () => {
    const month = { start: new Date("2026-12-01T00:00:00.000Z"), end: new Date("2026-12-31T23:59:59.999Z") }
    const reach = tierReach({
      spent: 48_000,
      spendGap: 30_000,
      window: month,
      asOf: new Date("2026-12-25T00:00:00Z"),
      latestFeedDate: "2026-12-12T00:00:00.000Z",
    })
    expect(reach.daysElapsed).toBe(12)
    expect(reach.daysRemaining).toBeCloseTo(19, 6)
    expect(reach.dailySpendRate).toBe(4_000)
    expect(reach.projectedPeriodSpend).toBeCloseTo(48_000 + 4_000 * 19, 2)
    expect(reach.reachable).toBe(true)
    expect(reach.judgeable).toBe(true)
  })

  it("paces a current feed on the wall clock", () => {
    const month = { start: new Date("2026-12-01T00:00:00.000Z"), end: new Date("2026-12-31T23:59:59.999Z") }
    const reach = tierReach({
      spent: 48_000,
      spendGap: 30_000,
      window: month,
      asOf: new Date("2026-12-25T00:00:00Z"),
      latestFeedDate: "2026-12-24T00:00:00.000Z",
    })
    expect(reach.daysElapsed).toBe(24)
    expect(reach.dailySpendRate).toBe(2_000)
    expect(reach.reachable).toBe(false)
  })
})
