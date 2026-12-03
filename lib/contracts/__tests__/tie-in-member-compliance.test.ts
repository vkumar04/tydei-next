import { describe, it, expect } from "vitest"
import {
  openPeriodDays,
  prorateAnnualMinimum,
  tieInMemberCompliance,
} from "@/lib/contracts/tie-in-member-compliance"

describe("tie-in member compliance against a prorated annual minimum", () => {
  it("counts the open period's days inclusively", () => {
    expect(openPeriodDays("2026-07-01", "2026-09-30")).toBe(92)
    expect(openPeriodDays("2026-07-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z")).toBe(184)
  })

  it("prorates a quarterly term's annual minimum to the quarter, and never above the annual figure", () => {
    expect(prorateAnnualMinimum(365_000, "2026-07-01", "2026-09-30")).toBeCloseTo(92_000, 6)
    expect(prorateAnnualMinimum(365_000, "2025-01-01", "2026-12-31")).toBe(365_000)
    expect(prorateAnnualMinimum(0, "2026-07-01", "2026-09-30")).toBe(0)
  })

  it("lets a quarterly term that is on pace read as met instead of permanently short", () => {
    const r = tieInMemberCompliance([
      {
        name: "Quarterly",
        minimumSpend: 365_000,
        open: { periodStart: "2026-07-01", periodEnd: "2026-09-30", qualifyingSpend: 95_000 },
      },
    ])
    expect(r.members[0]).toMatchObject({
      minimumSpend: 365_000,
      proratedMinimum: 92_000,
      metPct: 100,
    })
    expect(r.compliant).toBe(true)
  })

  it("compares a member with no open period against its annual minimum", () => {
    const r = tieInMemberCompliance([{ name: "Closed", minimumSpend: 10_000, open: null }])
    expect(r.members[0]).toMatchObject({ currentSpend: 0, proratedMinimum: 10_000, metPct: 0 })
    expect(r.compliant).toBe(false)
  })

  it("is not compliant with no members", () => {
    expect(tieInMemberCompliance([])).toEqual({
      members: [],
      membersMet: 0,
      compliant: false,
      overallCompliance: 0,
    })
  })
})
