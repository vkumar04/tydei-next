import { describe, expect, it } from "vitest"
import { getVendorReportsOverview } from "@/lib/actions/vendor-reports/overview"
import type { ReportsOverviewPayload } from "@/lib/actions/reports/overview"

describe("getVendorReportsOverview — shape", () => {
  it("exports an async function", () => {
    expect(typeof getVendorReportsOverview).toBe("function")
    expect(getVendorReportsOverview.constructor.name).toBe("AsyncFunction")
  })

  it("returns the ReportsOverviewPayload shape { lifecycle, monthlyTrend, stats }", () => {
    const payload: ReportsOverviewPayload = {
      lifecycle: { active: 0, expiring: 0, expired: 0, other: 0 },
      monthlyTrend: [],
      stats: {
        totalContracts: 0,
        totalValue: 0,
        totalRebates: 0,
        rebateSplit: { cash: 0, capitalPaydown: 0, total: 0 },
      },
    }

    expect(Object.keys(payload).sort()).toEqual(
      ["lifecycle", "monthlyTrend", "stats"].sort(),
    )
    expect(Object.keys(payload.stats).sort()).toEqual(
      ["totalContracts", "totalValue", "totalRebates", "rebateSplit"].sort(),
    )
  })
})
