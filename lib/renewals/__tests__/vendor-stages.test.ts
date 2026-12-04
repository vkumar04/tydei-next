import { describe, expect, it } from "vitest"
import {
  countVendorRenewalStages,
  DEFAULT_VENDOR_RENEWAL_STAGE,
  VENDOR_RENEWAL_AT_RISK_LABEL,
  expiringWithin90Days,
  VENDOR_RENEWAL_STAGES,
  vendorRenewalStage,
} from "@/lib/renewals/vendor-stages"
import { commitmentAtRiskSublabel } from "@/lib/renewals/hero-summary"

describe("vendor renewal stages", () => {
  it("uses the pre-Dec-1 stage names in the pre-Dec-1 tab order", () => {
    expect(VENDOR_RENEWAL_STAGES.map((s) => s.label)).toEqual([
      "Upcoming",
      "In Progress",
      "Healthy",
      "Expired",
    ])
  })

  it("keeps the old day thresholds", () => {
    expect(vendorRenewalStage({ daysUntilExpiry: -1, status: "active" })).toBe("expired")
    expect(vendorRenewalStage({ daysUntilExpiry: 30, status: "expired" })).toBe("expired")
    expect(vendorRenewalStage({ daysUntilExpiry: 0, status: "active" })).toBe("due_90")
    expect(vendorRenewalStage({ daysUntilExpiry: 90, status: "active" })).toBe("due_90")
    expect(vendorRenewalStage({ daysUntilExpiry: 91, status: "active" })).toBe("due_180")
    expect(vendorRenewalStage({ daysUntilExpiry: 180, status: "active" })).toBe("due_180")
    expect(vendorRenewalStage({ daysUntilExpiry: 181, status: "active" })).toBe("beyond_180")
  })

  it("counts every stage plus all", () => {
    const rows = [
      { daysUntilExpiry: -5, status: "expired" },
      { daysUntilExpiry: 10, status: "active" },
      { daysUntilExpiry: 120, status: "active" },
      { daysUntilExpiry: 400, status: "active" },
      { daysUntilExpiry: 400, status: "active" },
    ]
    expect(countVendorRenewalStages(rows)).toEqual({
      all: 5,
      expired: 1,
      due_90: 1,
      due_180: 1,
      beyond_180: 2,
    })
  })

  it("opens on the Upcoming tab (91-180 days)", () => {
    expect(DEFAULT_VENDOR_RENEWAL_STAGE).toBe("due_180")
  })

  it("the hero counts contracts expiring within 90 days as At-Risk", () => {
    expect(VENDOR_RENEWAL_AT_RISK_LABEL).toBe("At-Risk")
    expect(
      expiringWithin90Days([
        { daysUntilExpiry: -1 },
        { daysUntilExpiry: 0 },
        { daysUntilExpiry: 90 },
        { daysUntilExpiry: 91 },
      ]),
    ).toBe(2)
  })
})

describe("commitmentAtRiskSublabel (facility renewals hero)", () => {
  it("never says on pace when no contract has commitment data", () => {
    expect(commitmentAtRiskSublabel(0, 0)).toBe("no commitment data")
  })

  it("says how many were checked when none is under 80%", () => {
    expect(commitmentAtRiskSublabel(0, 4)).toBe(
      "none of 4 with commitment data under 80%",
    )
  })

  it("keeps the at-risk wording when some are under 80%", () => {
    expect(commitmentAtRiskSublabel(2, 4)).toBe("under 80% commitment")
  })
})
