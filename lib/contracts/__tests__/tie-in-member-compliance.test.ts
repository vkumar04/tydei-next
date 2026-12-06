import { describe, it, expect } from "vitest"
import {
  openPeriodDays,
  prorateAnnualMinimum,
  tieInMemberCompliance,
} from "@/lib/contracts/tie-in-member-compliance"
import { bundleMinimumMetPctLabel } from "@/lib/contracts/bundle-labels"
import { readFileSync } from "node:fs"
import { join } from "node:path"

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

  it("does not count a member at 99.76% of its minimum as met, and labels it 99.7%", () => {
    const r = tieInMemberCompliance([
      { name: "Short", minimumSpend: 100_000, open: null },
    ])
    expect(r.members[0].met).toBe(false)
    const short = tieInMemberCompliance([
      {
        name: "Almost",
        minimumSpend: 365_000,
        open: { periodStart: "2025-01-01", periodEnd: "2026-12-31", qualifyingSpend: 364_124 },
      },
    ])
    const m = short.members[0]
    expect(m.met).toBe(false)
    expect(short.membersMet).toBe(0)
    expect(short.compliant).toBe(false)
    expect(bundleMinimumMetPctLabel(m.metPct, m.met)).toBe("99.7%")
  })

  it("counts a member within half a cent of its minimum as met", () => {
    const r = tieInMemberCompliance([
      {
        name: "Penny",
        minimumSpend: 365_000,
        open: { periodStart: "2025-01-01", periodEnd: "2026-12-31", qualifyingSpend: 364_999.996 },
      },
    ])
    expect(r.members[0].met).toBe(true)
    expect(r.compliant).toBe(true)
    expect(bundleMinimumMetPctLabel(r.members[0].metPct, r.members[0].met)).toBe("100%")
  })

  it("renders every tie-in member percentage through bundleMinimumMetPctLabel", () => {
    for (const file of [
      "components/facility/rebate-optimizer/cross-vendor-tie-ins-card.tsx",
      "components/contracts/analytics/tie-in-compliance-card.tsx",
      "components/vendor/performance/vendor-tie-in-memberships-card.tsx",
    ]) {
      const src = readFileSync(join(process.cwd(), file), "utf8")
      expect(src).toContain("bundleMinimumMetPctLabel(")
      expect(src).not.toMatch(/metPct\.toFixed\(/)
    }
  })
})
