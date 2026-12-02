import { beforeEach, describe, expect, it, vi } from "vitest"
import { setOpenPeriodSpend } from "@/tests/support/open-period-projection-fake"

type Tier = {
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
}

let contractRows: Array<{
  id: string
  name: string
  vendorId: string
  status: string
  currentMarketShare: number | null
  complianceRate: number | null
  vendor: { name: string }
  terms: Array<{ id: string; termType: string; rebateMethod: string | null; tiers: Tier[] }>
}> = []
let cogAggRows: Array<{ vendorId: string; _sum: { extendedPrice: number } }> = []

vi.mock("@/lib/contracts/open-period-projection", async () =>
  (await import("@/tests/support/open-period-projection-fake")).fakeOpenPeriodProjectionModule(),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: vi.fn(async () => contractRows) },
    cOGRecord: { groupBy: vi.fn(async () => cogAggRows) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1", name: "Facility" } })),
}))

vi.mock("@/lib/serialize", () => ({ serialize: (x: unknown) => x }))

describe("getRebateOpportunities — dollar-valued tiers", () => {
  beforeEach(() => {
  setOpenPeriodSpend((c) =>
    cogAggRows
      .filter((r) => [c.vendorId, ...(c.additionalVendorIds ?? [])].includes(r.vendorId))
      .reduce((s, r) => s + r._sum.extendedPrice, 0),
  )
    contractRows = []
    cogAggRows = []
  })

  it("projects a fixed_rebate tier gap as the dollar delta, not dollars read as a percent of spend", async () => {
    contractRows = [
      {
        id: "tie-in",
        name: "Stryker Tie-In",
        vendorId: "v-syk",
        status: "active",
        currentMarketShare: null,
        complianceRate: null,
        vendor: { name: "Stryker" },
        terms: [
          {
            id: "t-1",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            tiers: [
              { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 10_000, rebateType: "fixed_rebate" },
              { tierNumber: 2, tierName: null, spendMin: 3_000_000, spendMax: null, rebateValue: 17_500, rebateType: "fixed_rebate" },
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-syk", _sum: { extendedPrice: 2_024_300 } }]

    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [opp] = await getRebateOpportunities()

    expect(opp.currentTier).toBe(1)
    expect(opp.nextTier).toBe(2)
    expect(opp.projectedAdditionalRebate).toBe(7_500)
    expect(opp.currentRebate).toBe(10_000)
    expect(opp.currentRebatePercent).toBe(0)
  })

  it("projects percent_of_spend uplift at the next-tier threshold, matching the engine action", async () => {
    contractRows = [
      {
        id: "pct",
        name: "Percent",
        vendorId: "v-p",
        status: "active",
        currentMarketShare: null,
        complianceRate: null,
        vendor: { name: "Vendor" },
        terms: [
          {
            id: "t-2",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            tiers: [
              { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
              { tierNumber: 2, tierName: null, spendMin: 500_000, spendMax: null, rebateValue: 0.04, rebateType: "percent_of_spend" },
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-p", _sum: { extendedPrice: 250_000 } }]

    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [opp] = await getRebateOpportunities()

    expect(opp.currentRebate).toBeCloseTo(5_000, 6)
    expect(opp.projectedAdditionalRebate).toBeCloseTo(15_000, 6)
  })
})
