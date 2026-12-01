import { describe, it, expect } from "vitest"
import {
  bucketAccrualsByCadence,
  type MultiTermTimelineRow,
} from "@/lib/contracts/accrual"

function yearOfMonths(year: number): MultiTermTimelineRow[] {
  return Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, "0")}`,
    spend: 1000,
    cumulativeSpend: 1000 * (i + 1),
    accruedAmount: 10,
    tierAchieved: 1,
    rebatePercent: 1,
    termContributions: [
      { termIndex: 0, accruedAmount: 10, tierAchieved: 1, rebatePercent: 1 },
    ],
  }))
}

describe("bucketAccrualsByCadence", () => {
  it("collapses a year into two semi-annual buckets", () => {
    const buckets = bucketAccrualsByCadence(yearOfMonths(2025), "semi_annual")
    expect(buckets).toHaveLength(2)
    expect(buckets.map((b) => b.label)).toEqual(["H1 2025", "H2 2025"])
    expect(buckets[0]!.periodStart.toISOString()).toBe("2025-01-01T00:00:00.000Z")
    expect(buckets[0]!.periodEnd.toISOString()).toBe("2025-06-30T23:59:59.999Z")
    expect(buckets[1]!.periodStart.toISOString()).toBe("2025-07-01T00:00:00.000Z")
    expect(buckets[1]!.periodEnd.toISOString()).toBe("2025-12-31T23:59:59.999Z")
    expect(buckets.map((b) => b.rebateEarned)).toEqual([60, 60])
    expect(buckets.map((b) => b.totalSpend)).toEqual([6000, 6000])
  })

  it("keeps monthly, quarterly and annual bucket counts", () => {
    const rows = yearOfMonths(2025)
    expect(bucketAccrualsByCadence(rows, "monthly")).toHaveLength(12)
    expect(bucketAccrualsByCadence(rows, "quarterly")).toHaveLength(4)
    expect(bucketAccrualsByCadence(rows, "annual")).toHaveLength(1)
  })

  it("orders semi-annual buckets chronologically across years", () => {
    const buckets = bucketAccrualsByCadence(
      [...yearOfMonths(2026), ...yearOfMonths(2025)],
      "semi_annual",
    )
    expect(buckets.map((b) => b.label)).toEqual([
      "H1 2025",
      "H2 2025",
      "H1 2026",
      "H2 2026",
    ])
  })
})
