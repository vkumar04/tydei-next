import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { facilityRebateYield } from "@/lib/dashboard/rebate-yield"
import {
  formatRebateYield,
  REBATE_YIELD_BASIS_NOTE,
} from "@/lib/dashboard/rebate-yield-display"
import { computeDashboardKPIs } from "@/lib/dashboard/kpi-calc"

describe("dashboard rebate yield (s1-dash-rebate-yield)", () => {
  it("divides rebates earned YTD by the facility's on-contract spend YTD", () => {
    const basis = facilityRebateYield(513_379.92, 3_351_005.41)
    expect(basis.rebateEarned).toBe(513_379.92)
    expect(basis.periodSpend).toBe(3_351_005.41)
    expect(basis.ratePct).toBeCloseTo((513_379.92 / 3_351_005.41) * 100, 10)
    expect(formatRebateYield(basis)).toBe("15.32%")
  })

  it("reads the YTD earned figure, never the lifetime one, so both sides share the year window", () => {
    const kpis = computeDashboardKPIs({
      contracts: [],
      totalSpendYTD: 5_000_000,
      onContractSpendYTD: 2_345_219.9,
      rebateAgg: {
        earnedYTD: 100_000,
        collectedYTD: 0,
        collectedOfEarnedYTD: 0,
        earnedLifetime: 3_255_597.11,
        collectedLifetime: 0,
        collectedOfEarnedLifetime: 0,
      },
      pendingAlerts: 0,
    })
    const basis = facilityRebateYield(kpis.totalRebatesEarnedYTD, kpis.onContractSpendYTD)
    expect(basis.ratePct).toBeCloseTo((100_000 / 2_345_219.9) * 100, 10)
    expect(basis.ratePct).toBeLessThan(100)
    const summary = readFileSync(join(process.cwd(), "lib/dashboard/kpi-summary.ts"), "utf8")
    expect(summary).toContain(
      "facilityRebateYield(kpis.totalRebatesEarnedYTD, kpis.onContractSpendYTD)",
    )
  })

  it("is '—' when there is no on-contract spend this year", () => {
    expect(facilityRebateYield(10_000, 0).ratePct).toBeNull()
    expect(formatRebateYield(facilityRebateYield(10_000, 0))).toBe("—")
    expect(formatRebateYield({ ratePct: 5.333 })).toBe("5.33%")
  })

  it("the dashboard tile prints the yield and its basis", () => {
    const client = readFileSync(
      join(process.cwd(), "components/facility/dashboard/dashboard-client.tsx"),
      "utf8",
    )
    expect(client).toContain("formatRebateYield(kpi.rebateYieldYTD)")
    expect(client).toContain("{REBATE_YIELD_BASIS_NOTE}")
    expect(REBATE_YIELD_BASIS_NOTE).toBe("Rebates earned YTD ÷ on-contract spend YTD")
  })
})
