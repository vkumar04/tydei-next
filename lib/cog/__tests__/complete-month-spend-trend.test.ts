import { describe, expect, it } from "vitest"
import { completeMonthSpendTrend } from "@/lib/cog/analytics"
import { buildMonthlySpendRebateTrend } from "@/lib/reports/monthly-trend"
import { spendTrendBasisLabel } from "@/components/facility/dashboard/dashboard-spend-trend-chart"

function monthly(values: Record<string, number>) {
  return Object.entries(values).map(([month, spend]) => ({ month, spend, rebate: 0 }))
}

describe("completeMonthSpendTrend", () => {
  it("on Dec 4 compares Sep–Nov with Jun–Aug and ignores the partial December", () => {
    const now = new Date("2026-12-04T10:00:00Z")
    const data = monthly({
      "2026-06": 100,
      "2026-07": 100,
      "2026-08": 100,
      "2026-09": 100,
      "2026-10": 100,
      "2026-11": 100,
      "2026-12": 5,
    })
    const t = completeMonthSpendTrend(data, now)
    expect(t.priorMonths).toEqual(["2026-06", "2026-07", "2026-08"])
    expect(t.recentMonths).toEqual(["2026-09", "2026-10", "2026-11"])
    expect(t.partialMonthKey).toBe("2026-12")
    expect(t.changePct).toBe(0)
    expect(t.trend).toBe("stable")
  })

  it("a partial current month no longer drags the badge down mid-month", () => {
    const now = new Date("2026-12-15T00:00:00Z")
    const spend = [
      ...["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"].map((m) => ({
        transactionDate: new Date(`${m}-10T00:00:00Z`),
        extendedPrice: 50,
      })),
      ...["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((m) => ({
        transactionDate: new Date(`${m}-10T00:00:00Z`),
        extendedPrice: 100,
      })),
      { transactionDate: new Date("2026-12-02T00:00:00Z"), extendedPrice: 10 },
    ]
    const bars = buildMonthlySpendRebateTrend(spend, [], { months: 12, referenceDate: now })
    expect(bars).toHaveLength(12)
    expect(bars[bars.length - 1].month).toBe("2026-12")
    const t = completeMonthSpendTrend(bars, now)
    expect(t.changePct).toBe(0)
    expect(t.trend).toBe("stable")
  })

  it("classifies a real drop across complete months", () => {
    const now = new Date("2026-12-15T00:00:00Z")
    const data = monthly({
      "2026-06": 200,
      "2026-07": 200,
      "2026-08": 200,
      "2026-09": 100,
      "2026-10": 100,
      "2026-11": 100,
      "2026-12": 1,
    })
    const t = completeMonthSpendTrend(data, now)
    expect(t.changePct).toBeCloseTo(-50, 10)
    expect(t.trend).toBe("down")
  })

  it("crosses a year boundary", () => {
    const t = completeMonthSpendTrend([], new Date("2027-02-10T00:00:00Z"))
    expect(t.priorMonths).toEqual(["2026-08", "2026-09", "2026-10"])
    expect(t.recentMonths).toEqual(["2026-11", "2026-12", "2027-01"])
    expect(t.trend).toBe("stable")
  })

  it("names its basis", () => {
    const t = completeMonthSpendTrend([], new Date("2026-12-04T00:00:00Z"))
    expect(spendTrendBasisLabel(t)).toBe(
      "Sep 26–Nov 26 vs Jun 26–Aug 26, complete months only",
    )
  })
})
