import { describe, expect, it } from "vitest"
import { vendorPOHeroStats } from "@/lib/vendor/po-hero-stats"

describe("vendorPOHeroStats", () => {
  it("leaves cancelled orders out of Total POs, as Total Value does", () => {
    const stats = vendorPOHeroStats({
      total: 2,
      totalValue: 2_784,
      statusCounts: { draft: 0, pending: 0, approved: 1, sent: 0, completed: 0, cancelled: 1 },
    })
    expect(stats.totalPOs).toBe(1)
    expect(stats.totalValue).toBe(2_784)
  })

  it("rates completion over the orders that are not cancelled", () => {
    const stats = vendorPOHeroStats({
      total: 5,
      totalValue: 0,
      statusCounts: { draft: 1, pending: 1, approved: 0, sent: 0, completed: 2, cancelled: 1 },
    })
    expect(stats.totalPOs).toBe(4)
    expect(stats.pendingApproval).toBe(2)
    expect(stats.fulfilled).toBe(2)
    expect(stats.completionRate).toBe(50)
  })

  it("handles missing data", () => {
    expect(vendorPOHeroStats({ total: 0, totalValue: 0, statusCounts: undefined })).toEqual({
      totalPOs: 0,
      totalValue: 0,
      pendingApproval: 0,
      fulfilled: 0,
      completionRate: 0,
    })
  })
})
