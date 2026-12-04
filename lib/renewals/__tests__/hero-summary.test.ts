import { describe, it, expect } from "vitest"
import {
  bucketRenewalWindows,
  renewalsHeadline,
  renewalsScopeNote,
} from "../hero-summary"

describe("bucketRenewalWindows", () => {
  it("splits days into overdue / 30 / 60 / 90 windows", () => {
    expect(bucketRenewalWindows([-49, 0, 30, 31, 60, 61, 90, 91, 400])).toEqual({
      overdue: 1,
      expiring30: 2,
      expiring60: 2,
      expiring90: 2,
      criticalUnstarted: 2,
    })
  })

  it("counts overdue and <=14-day contracts as needing action", () => {
    expect(bucketRenewalWindows([-3, 14, 15]).criticalUnstarted).toBe(2)
  })
})

describe("renewalsHeadline", () => {
  const zero = { overdue: 0, expiring30: 0, expiring60: 0, expiring90: 0 }

  it("prod regression: an expired contract is never 'more than 90 days from expiration'", () => {
    const windows = bucketRenewalWindows([-49, 300])
    const headline = renewalsHeadline({ totalContracts: 5, ...windows })
    expect(headline).toBe("1 contract has already expired.")
    expect(headline).not.toMatch(/more than 90 days/)
  })

  it("names both expired and upcoming contracts", () => {
    expect(
      renewalsHeadline({
        totalContracts: 8,
        overdue: 2,
        expiring30: 1,
        expiring60: 0,
        expiring90: 2,
      }),
    ).toBe("2 contracts have already expired and 3 more expire in the next 90 days.")
    expect(
      renewalsHeadline({ totalContracts: 3, ...zero, overdue: 1, expiring60: 1 }),
    ).toBe("1 contract has already expired and 1 more expires in the next 90 days.")
  })

  it("counts every 0-90 day window in the upcoming total", () => {
    expect(
      renewalsHeadline({ totalContracts: 5, ...zero, expiring30: 1, expiring90: 1 }),
    ).toBe("2 contracts expire in the next 90 days.")
    expect(renewalsHeadline({ totalContracts: 5, ...zero, expiring60: 1 })).toBe(
      "1 contract expires in the next 90 days.",
    )
  })

  it("names the whole portfolio only when nothing is expired or due", () => {
    expect(renewalsHeadline({ totalContracts: 5, ...zero })).toBe(
      "All 5 contracts are more than 90 days from expiration.",
    )
    expect(renewalsHeadline({ totalContracts: 5, ...zero, overdue: 1 })).not.toMatch(/^All /)
  })

  it("handles empty and still-loading portfolios", () => {
    expect(renewalsHeadline({ totalContracts: 0, ...zero })).toBe(
      "No contracts on file yet.",
    )
    expect(renewalsHeadline({ totalContracts: null, ...zero })).toBe(
      "Reviewing your renewal pipeline…",
    )
  })

  it("still reports window data while the portfolio total is loading", () => {
    expect(renewalsHeadline({ totalContracts: null, ...zero, overdue: 1 })).toBe(
      "1 contract has already expired.",
    )
  })
})

describe("renewalsScopeNote", () => {
  it("explains why the list holds fewer rows than the portfolio", () => {
    expect(
      renewalsScopeNote({ listed: 2, totalContracts: 5, windowDays: 365 }),
    ).toBe(
      "Showing 2 of 5 contracts: those already expired or up for renewal within 365 days. Drafts, pending, evergreen, and later-expiring contracts are not listed.",
    )
  })

  it("stays silent when the list is the whole portfolio or the total is unknown", () => {
    expect(renewalsScopeNote({ listed: 5, totalContracts: 5, windowDays: 365 })).toBeNull()
    expect(renewalsScopeNote({ listed: 2, totalContracts: null, windowDays: 365 })).toBeNull()
  })
})
