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
  })
})

describe("tierReachClock", () => {
  it("measures elapsed days to the day after the latest matched purchase", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-03-01T00:00:00Z"), latestSpendDate: "2026-02-19T00:00:00.000Z" })
    expect(clock.daysElapsed).toBe(50)
    expect(clock.daysSinceData).toBe(9)
    expect(clock.daysElapsed + clock.daysRemaining).toBeCloseTo((window.end.getTime() - window.start.getTime()) / MS_PER_DAY, 9)
  })

  it("caps the data date at today", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-03-01T00:00:00Z"), latestSpendDate: "2026-03-20T00:00:00.000Z" })
    expect(clock.daysElapsed).toBe(59)
    expect(clock.daysSinceData).toBe(0)
  })

  it("starts from the window start when the window has no matched purchase", () => {
    const clock = tierReachClock({ window, asOf: new Date("2026-01-11T00:00:00Z"), latestSpendDate: null })
    expect(clock.daysElapsed).toBe(0)
    expect(clock.daysSinceData).toBe(10)
  })
})

describe("tierReach", () => {
  it("a late import no longer understates the daily rate", () => {
    const asOf = new Date("2026-03-01T00:00:00Z")
    const late = tierReach({ spent: 50_000, spendGap: 100_000, window, asOf, latestSpendDate: "2026-02-19T00:00:00.000Z" })
    const current = tierReach({ spent: 50_000, spendGap: 100_000, window, asOf, latestSpendDate: "2026-02-28T00:00:00.000Z" })
    expect(late.dailySpendRate).toBeCloseTo(1_000, 9)
    expect(current.dailySpendRate).toBeCloseTo(50_000 / 59, 9)
    expect(late.judgeable).toBe(true)
  })

  it("is not judgeable with data older than 14 days", () => {
    const reach = tierReach({
      spent: 50_000,
      spendGap: 100_000,
      window,
      asOf: new Date("2026-03-01T00:00:00Z"),
      latestSpendDate: "2026-02-10T00:00:00.000Z",
    })
    expect(reach.judgeable).toBe(false)
    expect(reach.unjudgeableReason).toBe("data_stale")
  })
})
