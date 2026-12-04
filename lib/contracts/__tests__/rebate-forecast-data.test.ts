import { describe, it, expect, vi, beforeEach } from "vitest"

const timelineMock = vi.fn()

vi.mock("@/lib/contracts/accrual-timeline/build-timeline", () => ({
  buildAccrualTimelineForContract: (...args: unknown[]) => timelineMock(...args),
}))

const tier = (n: number, min: number, rate: number) => ({
  tierNumber: n,
  tierName: null,
  spendMin: min,
  spendMax: null,
  rebateValue: rate,
  rebateType: "percent_of_spend",
  fixedRebateAmount: null,
})

const contract = {
  id: "c-1",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: [],
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  expirationDate: new Date("2028-12-31T00:00:00Z"),
  status: "active",
  contractType: "usage",
  productCategory: null,
  contractFacilities: [],
  pricingItems: [],
  terms: [
    {
      id: "t-ended",
      termType: "spend_rebate",
      effectiveStart: new Date("2025-01-01T00:00:00Z"),
      effectiveEnd: new Date("2025-12-31T00:00:00Z"),
      evaluationPeriod: "annual",
      rebateMethod: "cumulative",
      tiers: [tier(1, 0, 0.01)],
    },
    {
      id: "t-open",
      termType: "spend_rebate",
      effectiveStart: new Date("2026-01-01T00:00:00Z"),
      effectiveEnd: new Date("2028-12-31T00:00:00Z"),
      evaluationPeriod: "annual",
      rebateMethod: "cumulative",
      tiers: [tier(1, 0, 0.04)],
    },
  ],
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirstOrThrow: vi.fn(async () => contract) },
    cOGRecord: { findMany: vi.fn(async () => []) },
  },
}))

import { buildRebateForecastForContract } from "@/lib/contracts/rebate-forecast-data"

const now = new Date("2026-07-15T12:00:00Z")
const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]

beforeEach(() => {
  timelineMock.mockReset()
  timelineMock.mockResolvedValue({
    rows: months.map((m, i) => ({
      month: m,
      spend: 10_000,
      cumulativeSpend: 10_000 * (i + 1),
      tierAchieved: 1,
      rebatePercent: 4,
      accruedAmount: m === "2026-07" ? 2_800 : 0,
    })),
    openPeriods: [
      {
        termId: "t-open",
        periodStart: "2026-01-01T00:00:00.000Z",
        periodEnd: "2026-12-31T23:59:59.999Z",
        qualifyingSpend: 70_000,
        payingSpend: 35_000,
        tierSpend: 70_000,
        share: 0.5,
        tierAchieved: 1,
        rebatePercent: 4,
        projected: 1_400,
      },
    ],
    totals: { earned: 0, projected: 1_400 },
  })
})

describe("buildRebateForecastForContract", () => {
  it("passes its clock to the timeline as asOf", async () => {
    await buildRebateForecastForContract("c-1", "fac-1", 6, now)
    expect(timelineMock).toHaveBeenCalledWith(expect.objectContaining({ id: "c-1" }), "fac-1", { asOf: now, spendBasis: "accrual" })
  })

  it("rates history like the forecast: monthly matched spend × open-period term rate × paid share", async () => {
    const result = await buildRebateForecastForContract("c-1", "fac-1", 6, now)
    expect(result.history.map((p) => p.period)).toEqual(months)
    for (const p of result.history) {
      expect(p.achievedRatePct).toBe(4)
      expect(p.rebateForPeriod).toBeCloseTo(10_000 * 0.04 * 0.5, 2)
    }
    expect(result.forecast[0]!.achievedRatePct).toBe(4)
    expect(result.openPeriodProjected).toBe(1_400)
  })
})
