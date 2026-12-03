import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { closedPeriodUtilization } from "@/lib/contracts/contract-utilization"
import { calculateRebateUtilization } from "@/lib/contracts/performance"
import { prorateTierLikes } from "@/lib/contracts/accrual"

const PERCENT = [
  { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 2, fixedRebateAmount: null },
  { tierNumber: 2, spendMin: 500_000, spendMax: null, rebateValue: 3, fixedRebateAmount: null },
  { tierNumber: 3, spendMin: 1_000_000, spendMax: null, rebateValue: 4, fixedRebateAmount: null },
]

const FIXED = [
  { tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0, fixedRebateAmount: 10_000 },
  { tierNumber: 2, spendMin: 500_000, spendMax: null, rebateValue: 0, fixedRebateAmount: 30_000 },
]

describe("closedPeriodUtilization", () => {
  it.each(["cumulative", "marginal"] as const)(
    "a fully paid %s period matches the earned-over-ceiling utilization",
    (method) => {
      const closed = closedPeriodUtilization({ tiers: PERCENT, method, tierSpend: 750_000, share: 1 })
      const legacy = calculateRebateUtilization(750_000, PERCENT, method)
      expect(closed.actualRebate).toBeCloseTo(legacy.actualRebate, 9)
      expect(closed.maxPossibleRebate).toBeCloseTo(legacy.maxPossibleRebate, 9)
      expect(closed.utilizationPct).toBeCloseTo(legacy.utilizationPct, 9)
    },
  )

  it("a partly carved percent period scales earned and ceiling by the paid share, so the ratio holds", () => {
    const full = closedPeriodUtilization({ tiers: PERCENT, method: "cumulative", tierSpend: 750_000, share: 1 })
    const partial = closedPeriodUtilization({ tiers: PERCENT, method: "cumulative", tierSpend: 750_000, share: 0.4 })
    expect(partial.actualRebate).toBeCloseTo(full.actualRebate * 0.4, 9)
    expect(partial.maxPossibleRebate).toBeCloseTo(full.maxPossibleRebate * 0.4, 9)
    expect(partial.utilizationPct).toBeCloseTo(full.utilizationPct, 9)
  })

  it("a period whose matched spend was all carve-out had nothing payable", () => {
    const none = closedPeriodUtilization({ tiers: PERCENT, method: "cumulative", tierSpend: 750_000, share: 0 })
    expect(none.actualRebate).toBe(0)
    expect(none.maxPossibleRebate).toBe(0)
  })

  it("a fixed-dollar tier is paid in full whatever the paid share", () => {
    const paid = closedPeriodUtilization({ tiers: FIXED, method: "cumulative", tierSpend: 200_000, share: 0 })
    expect(paid.actualRebate).toBe(10_000)
    expect(paid.maxPossibleRebate).toBeGreaterThan(0)
    expect(paid.utilizationPct).toBeCloseTo(
      calculateRebateUtilization(200_000, FIXED, "cumulative").utilizationPct,
      9,
    )
  })

  it("prorates the thresholds of a stub period before measuring", () => {
    const tiers = prorateTierLikes(PERCENT, 0.5)
    const closed = closedPeriodUtilization({ tiers, method: "cumulative", tierSpend: 500_000, share: 1 })
    expect(closed.utilizationPct).toBe(100)
  })
})
