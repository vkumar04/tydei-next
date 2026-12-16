import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  setNoOpenPeriod,
  setOpenPeriodFailure,
  setOpenPeriodEnd,
  setOpenPeriodLatestSpendDate,
  setOpenPeriodSpend,
  setOpenPeriodStart,
} from "@/tests/support/open-period-projection-fake"
import { evaluateScenario } from "@/components/facility/rebate-optimizer/scenario-math"

type Tier = {
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
}

type Term = {
  id: string
  termType: string
  rebateMethod: string | null
  boundaryRule: string | null
  effectiveStart?: Date | null
  effectiveEnd?: Date | null
  tiers: Tier[]
}

type Contract = {
  id: string
  name: string
  vendorId: string
  facilityId: string | null
  status: string
  effectiveDate?: Date
  expirationDate: Date
  vendor: { id: string; name: string }
  terms: Term[]
}

type CogAggRow = { vendorId: string; _sum: { extendedPrice: number } }

let contractRows: Contract[] = []
let cogAggRows: CogAggRow[] = []
let lastContractWhere: Record<string, unknown> | null = null
let feedDate: string | null | undefined = undefined

vi.mock("@/lib/contracts/open-period-projection", async () =>
  (await import("@/tests/support/open-period-projection-fake")).fakeOpenPeriodProjectionModule(),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(
        async ({ where }: { where?: Record<string, unknown> } = {}) => {
          lastContractWhere = where ?? null
          const status = (where?.status as { in: string[] } | undefined)?.in ?? [
            "active",
            "expiring",
          ]
          return contractRows.filter((c) => status.includes(c.status))
        },
      ),
    },
    cOGRecord: {
      findFirst: vi.fn(
        async ({ where }: { where: { transactionDate: { lte: Date } } }) =>
          feedDate === null
            ? null
            : { transactionDate: feedDate === undefined ? where.transactionDate.lte : new Date(feedDate) },
      ),
      groupBy: vi.fn(
        async ({
          where,
        }: {
          where: { vendorId?: { in?: string[] }; facilityId?: string }
        }) => {
          const ids = where.vendorId?.in ?? []
          return cogAggRows.filter((r) => ids.includes(r.vendorId))
        },
      ),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({
    user: { id: "user-1" },
    facility: { id: "fac-1" },
  }),
}))

import { getRebateOpportunities } from "@/lib/actions/rebate-optimizer-engine"
import { buildFacilityEngineOpportunities } from "@/lib/rebate-optimizer/engine-opportunities"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { openPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { TierProgressProjectionCard } from "@/components/shared/reports/tier-progress-projection-card"

function makeTier(
  tierNumber: number,
  spendMin: number,
  rebateValue: number,
  rebateType = "percent_of_spend",
): Tier {
  return {
    tierNumber,
    tierName: `Tier ${tierNumber}`,
    spendMin,
    spendMax: null,
    rebateValue,
    rebateType,
  }
}

beforeEach(() => {
  setOpenPeriodSpend((c) =>
    cogAggRows
      .filter((r) => [c.vendorId, ...(c.additionalVendorIds ?? [])].includes(r.vendorId))
      .reduce((s, r) => s + r._sum.extendedPrice, 0),
  )
  vi.clearAllMocks()
  contractRows = []
  cogAggRows = []
  lastContractWhere = null
  feedDate = undefined
})

describe("getRebateOpportunities (engine-wired)", () => {
  it("scopes via contractsOwnedByFacility and active+expiring status", async () => {
    await getRebateOpportunities()

    expect(lastContractWhere).not.toBeNull()
    const w = lastContractWhere as {
      status: { in: string[] }
      OR: unknown
    }
    expect(w.status.in).toEqual(["active", "expiring"])
    expect(w.OR).toBeTruthy()
  })

  it("returns an opportunity when spend qualifies a next-tier jump", async () => {
    contractRows = [
      {
        id: "c-1",
        name: "Medline Supply",
        vendorId: "v-1",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-1", name: "Medline" },
        terms: [
          {
            id: "t-1",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [
              makeTier(1, 0, 0.02),
              makeTier(2, 100_000, 0.03),
              makeTier(3, 250_000, 0.05),
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-1", _sum: { extendedPrice: 150_000 } }]

    const result = await getRebateOpportunities()

    expect(result.opportunities).toHaveLength(1)
    const opp = result.opportunities[0]!
    expect(opp.contractId).toBe("c-1")
    expect(opp.currentSpend).toBe(150_000)
    expect(opp.nextTierNumber).toBe(3)
    expect(opp.currentRebateRate).toBeCloseTo(3, 9)
    expect(opp.currentRebate).toBeCloseTo(4_500, 6)
    expect(opp.projectedRebate).toBeCloseTo(12_500, 6)
    expect(opp.additionalRebate).toBeCloseTo(8_000, 6)
    expect(result.droppedContracts).toEqual([])
  })

  it("values fixed_rebate tiers as flat dollars, not as a percent of spend", async () => {
    contractRows = [
      {
        id: "c-fixed",
        name: "Fixed Ladder",
        vendorId: "v-f",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-f", name: "FixedCo" },
        terms: [
          {
            id: "t-f",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [
              makeTier(1, 0, 10_000, "fixed_rebate"),
              makeTier(2, 3_000_000, 25_000, "fixed_rebate"),
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-f", _sum: { extendedPrice: 2_500_000 } }]

    const result = await getRebateOpportunities()
    const opp = result.opportunities[0]!
    expect(opp.currentRebate).toBe(10_000)
    expect(opp.projectedRebate).toBe(25_000)
    expect(opp.additionalRebate).toBe(15_000)
    expect(opp.currentRebateRate).toBe(0)
  })

  it("projects no spend-basis dollars for fixed_rebate_per_unit tiers", async () => {
    contractRows = [
      {
        id: "c-unit",
        name: "Per Unit",
        vendorId: "v-u",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-u", name: "UnitCo" },
        terms: [
          {
            id: "t-u",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [
              makeTier(1, 0, 100, "fixed_rebate_per_unit"),
              makeTier(2, 3_000_000, 150, "fixed_rebate_per_unit"),
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-u", _sum: { extendedPrice: 2_500_000 } }]

    const result = await getRebateOpportunities()
    expect(result.opportunities).toHaveLength(0)
    expect(result.droppedContracts).toEqual([
      {
        contractId: "c-unit",
        contractName: "Per Unit",
        vendorName: "UnitCo",
        reason: "NO_ADDITIONAL_REBATE",
      },
    ])
  })

  it("keeps a spend in the gap between a stored spendMax and the next spendMin in the lower tier", async () => {
    contractRows = [
      {
        id: "c-gap",
        name: "Gap Ladder",
        vendorId: "v-g",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-g", name: "GapCo" },
        terms: [
          {
            id: "t-g",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [
              { ...makeTier(1, 0, 0.02), spendMax: 5_499_999 },
              { ...makeTier(2, 5_500_000, 0.03), spendMax: 5_999_999 },
              makeTier(3, 6_000_000, 0.04),
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-g", _sum: { extendedPrice: 5_499_999.5 } }]

    const result = await getRebateOpportunities()
    const opp = result.opportunities[0]!
    expect(opp.currentTierNumber).toBe(1)
    expect(opp.currentRebate).toBeCloseTo(109_999.99, 6)
    expect(opp.nextTierNumber).toBe(2)
  })

  it("drops contracts with no rebate terms as NO_REBATE_TERMS", async () => {
    contractRows = [
      {
        id: "c-2",
        name: "Empty Terms Co",
        vendorId: "v-2",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-2", name: "EmptyVendor" },
        terms: [],
      },
    ]
    cogAggRows = [{ vendorId: "v-2", _sum: { extendedPrice: 50_000 } }]

    const result = await getRebateOpportunities()

    expect(result.opportunities).toEqual([])
    expect(result.droppedContracts).toHaveLength(1)
    expect(result.droppedContracts[0]!.reason).toBe("NO_REBATE_TERMS")
  })

  it("maps carve_out / po_rebate term types and drops ONLY_CARVE_OUT_OR_PO_REBATE", async () => {
    contractRows = [
      {
        id: "c-3",
        name: "Carve Only",
        vendorId: "v-3",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-3", name: "Carver" },
        terms: [
          {
            id: "t-3",
            termType: "carve_out",
            rebateMethod: null,
            boundaryRule: null,
            tiers: [],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-3", _sum: { extendedPrice: 200_000 } }]

    const result = await getRebateOpportunities()

    expect(result.opportunities).toEqual([])
    expect(result.droppedContracts).toHaveLength(1)
    expect(result.droppedContracts[0]!.reason).toBe(
      "ONLY_CARVE_OUT_OR_PO_REBATE",
    )
  })

  it("keeps a zero-spend contract on day 1 of a new window, with its scenarios", async () => {
    contractRows = [
      {
        id: "c-4",
        name: "Day One",
        vendorId: "v-4",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-12-31"),
        vendor: { id: "v-4", name: "Ghost" },
        terms: [
          {
            id: "t-4",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 0.02), makeTier(2, 100_000, 0.03)],
          },
        ],
      },
    ]
    cogAggRows = []

    const result = await getRebateOpportunities()

    expect(result.droppedContracts).toEqual([])
    expect(result.opportunities).toHaveLength(1)
    const opp = result.opportunities[0]!
    expect(opp.currentSpend).toBe(0)
    expect(opp.nextTierNumber).toBe(2)
    expect(opp.spendNeeded).toBe(100_000)
    expect(opp.additionalRebate).toBeCloseTo(3_000, 6)
    expect(opp.whatIf.share).toBe(1)
    const scenario = evaluateScenario(opp, 100_000)
    expect(scenario.reachesNextTier).toBe(true)
    expect(scenario.projectedRebate).toBeCloseTo(3_000, 6)
    expect(scenario.rebateDelta).toBeCloseTo(3_000, 6)
  })

  it("drops a spend contract whose terms have no open period as NO_OPEN_PERIOD", async () => {
    contractRows = [
      {
        id: "c-closed",
        name: "Closed",
        vendorId: "v-c",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-12-31"),
        vendor: { id: "v-c", name: "Closed Co" },
        terms: [
          {
            id: "t-closed",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 0.02), makeTier(2, 100_000, 0.03)],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-c", _sum: { extendedPrice: 50_000 } }]
    setNoOpenPeriod(["c-closed"])

    const result = await getRebateOpportunities()

    expect(result.opportunities).toEqual([])
    expect(result.droppedContracts[0]?.reason).toBe("NO_OPEN_PERIOD")
  })

  it("uses the spend term that has an open period when year 1 has ended and year 2 is open", async () => {
    contractRows = [
      {
        id: "c-seq",
        name: "Sequential Terms",
        vendorId: "v-s",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-12-31"),
        vendor: { id: "v-s", name: "SeqCo" },
        terms: [
          {
            id: "t-year-1",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 0.01), makeTier(2, 500_000, 0.02)],
          },
          {
            id: "t-year-2",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 0.02), makeTier(2, 100_000, 0.04)],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-s", _sum: { extendedPrice: 60_000 } }]
    setNoOpenPeriod(["t-year-1"])

    const result = await getRebateOpportunities()

    expect(result.droppedContracts).toEqual([])
    const opp = result.opportunities[0]!
    expect(opp.termId).toBe("t-year-2")
    expect(opp.nextTierThreshold).toBe(100_000)
    expect(opp.spendNeeded).toBe(40_000)
    expect(opp.additionalRebate).toBeCloseTo(4_000 - 1_200, 6)
  })

  it("paces ranked alerts on open-period spend per month elapsed, not per 12 months", async () => {
    const day = 24 * 60 * 60 * 1000
    contractRows = [
      {
        id: "c-pace",
        name: "Fast Mover",
        vendorId: "v-p",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date(Date.now() + 60 * day),
        vendor: { id: "v-p", name: "PaceCo" },
        terms: [
          {
            id: "t-pace",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 0.02), makeTier(2, 100_000, 0.03)],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-p", _sum: { extendedPrice: 60_000 } }]
    setOpenPeriodStart(new Date(Date.now() - 30 * day).toISOString())
    setOpenPeriodEnd(new Date(Date.now() + 60 * day).toISOString())

    const fast = await getRebateOpportunities()
    expect(fast.rankedAlerts.map((a) => a.kind)).not.toContain("missed_tier_opportunity")

    setOpenPeriodStart(new Date(Date.now() - 360 * day).toISOString())
    const slow = await getRebateOpportunities()
    expect(slow.rankedAlerts.map((a) => a.kind)).toContain("missed_tier_opportunity")
  })

  it("emits ranked alerts through generateRebateAlerts for each opportunity", async () => {
    contractRows = [
      {
        id: "c-hot",
        name: "Almost There",
        vendorId: "v-hot",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date(
          new Date().getTime() + 365 * 24 * 60 * 60 * 1000,
        ),
        vendor: { id: "v-hot", name: "Hot Vendor" },
        terms: [
          {
            id: "t-hot",
            termType: "spend_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [makeTier(1, 0, 2), makeTier(2, 100_000, 3)],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-hot", _sum: { extendedPrice: 98_000 } }]

    const result = await getRebateOpportunities()

    expect(result.opportunities).toHaveLength(1)
    expect(result.rankedAlerts.length).toBeGreaterThan(0)
    const firstAlert = result.rankedAlerts[0]!
    expect(firstAlert.contractId).toBe("c-hot")
    expect(["at_tier_threshold", "approaching_next_tier"]).toContain(
      firstAlert.kind,
    )
  })

  it("drops a volume_rebate-only contract from the spend optimizer (Charles 2026-04-25 audit B1)", async () => {
    contractRows = [
      {
        id: "c-vol",
        name: "Med Spine",
        vendorId: "v-vol",
        facilityId: "fac-1",
        status: "active",
        expirationDate: new Date("2027-03-31"),
        vendor: { id: "v-vol", name: "Medtronic" },
        terms: [
          {
            id: "t-vol",
            termType: "volume_rebate",
            rebateMethod: "cumulative",
            boundaryRule: "exclusive",
            tiers: [
              makeTier(1, 0, 0.02),
              makeTier(2, 100_000, 0.03),
              makeTier(3, 250_000, 0.05),
            ],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-vol", _sum: { extendedPrice: 120_000 } }]

    const result = await getRebateOpportunities()

    expect(result.opportunities).toHaveLength(0)

    const w = lastContractWhere as {
      status: { in: string[] }
      terms: { some: { tiers: { some: Record<string, never> } } }
    }
    expect(w.terms).toEqual({ some: { tiers: { some: {} } } })
  })

  it("serializes all Decimals — opportunities survive JSON round-trip", async () => {
    contractRows = [
      {
        id: "c-json",
        name: "Serialize Me",
        vendorId: "v-json",
        facilityId: "fac-1",
        status: "expiring",
        expirationDate: new Date("2027-01-01"),
        vendor: { id: "v-json", name: "JsonVendor" },
        terms: [
          {
            id: "t-json",
            termType: "spend_rebate",
            rebateMethod: "marginal",
            boundaryRule: "inclusive",
            tiers: [makeTier(1, 0, 1), makeTier(2, 50_000, 2)],
          },
        ],
      },
    ]
    cogAggRows = [{ vendorId: "v-json", _sum: { extendedPrice: 30_000 } }]

    const result = await getRebateOpportunities()
    const json = JSON.stringify(result)
    const parsed = JSON.parse(json) as typeof result
    expect(parsed.opportunities[0]?.contractId).toBe("c-json")
  })
})

describe("getRebateOpportunities failure isolation", () => {
  function spendContract(id: string, vendorId: string): Contract {
    return {
      id,
      name: `Contract ${id}`,
      vendorId,
      facilityId: "fac-1",
      status: "active",
      expirationDate: new Date("2027-06-30"),
      vendor: { id: vendorId, name: `Vendor ${vendorId}` },
      terms: [
        {
          id: `t-${id}`,
          termType: "spend_rebate",
          rebateMethod: "cumulative",
          boundaryRule: "exclusive",
          tiers: [makeTier(1, 0, 0.02), makeTier(2, 100_000, 0.04)],
        },
      ],
    }
  }

  it("drops a contract whose projection throws with a reason and still projects the rest", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    contractRows = [spendContract("c-ok", "v-ok"), spendContract("c-bad", "v-bad")]
    cogAggRows = [
      { vendorId: "v-ok", _sum: { extendedPrice: 90_000 } },
      { vendorId: "v-bad", _sum: { extendedPrice: 90_000 } },
    ]
    setOpenPeriodFailure(["c-bad"])

    const result = await getRebateOpportunities()

    expect(result.opportunities.map((o) => o.contractId)).toEqual(["c-ok"])
    expect(result.opportunities[0]!.additionalRebate).toBeCloseTo(0.04 * 100_000 - 0.02 * 90_000, 6)
    expect(result.droppedContracts).toEqual([
      { contractId: "c-bad", contractName: "Contract c-bad", vendorName: "Vendor v-bad", reason: "PROJECTION_FAILED" },
    ])
    expect(errorSpy).toHaveBeenCalledWith(
      "[loadFacilityOptimizerProjections]",
      expect.any(Error),
      { facilityId: "fac-1", contractId: "c-bad" },
    )
    errorSpy.mockRestore()
  })
})


describe("missed-tier alerts project from days elapsed in the open period", () => {
  function ladderContract(nextTierAt: number, overrides: Partial<Contract> = {}, term: Partial<Term> = {}): Contract {
    return {
      id: "c-reach",
      name: "Reach Co",
      vendorId: "v-reach",
      facilityId: "fac-1",
      status: "active",
      effectiveDate: new Date("2026-01-01T00:00:00Z"),
      expirationDate: new Date("2027-12-31T00:00:00Z"),
      vendor: { id: "v-reach", name: "Reach Vendor" },
      terms: [
        {
          id: "t-reach",
          termType: "spend_rebate",
          rebateMethod: "cumulative",
          boundaryRule: "exclusive",
          tiers: [makeTier(1, 0, 0.02), makeTier(2, nextTierAt, 0.03)],
          ...term,
        },
      ],
      ...overrides,
    }
  }

  async function missedKinds(asOf: string): Promise<string[]> {
    const result = await buildFacilityEngineOpportunities("fac-1", new Date(asOf))
    return result.rankedAlerts
      .filter((a) => a.kind === "missed_tier_opportunity")
      .map((a) => a.contractId)
  }

  it.each([
    { label: "monthly, day 10, $50k spent, $60k gap", start: "2026-12-01", end: "2026-12-31", asOf: "2026-12-10T00:00:00Z", spent: 50_000, gap: 60_000 },
    { label: "monthly, day 15, $50k spent, $40k gap", start: "2026-12-01", end: "2026-12-31", asOf: "2026-12-15T00:00:00Z", spent: 50_000, gap: 40_000 },
    { label: "quarterly, day 10, $30k spent, $200k gap", start: "2026-10-01", end: "2026-12-31", asOf: "2026-10-10T00:00:00Z", spent: 30_000, gap: 200_000 },
  ])("does not alert for $label", async ({ start, end, asOf, spent, gap }) => {
    contractRows = [ladderContract(spent + gap)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: spent } }]
    setOpenPeriodStart(`${start}T00:00:00.000Z`)
    setOpenPeriodEnd(`${end}T23:59:59.999Z`)

    expect(await missedKinds(asOf)).toEqual([])
  })

  it("alerts when the gap is out of reach late in the period", async () => {
    contractRows = [ladderContract(110_000)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 50_000 } }]
    setOpenPeriodStart("2026-12-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")

    expect(await missedKinds("2026-12-25T00:00:00Z")).toEqual(["c-reach"])
  })

  it("stays quiet before a quarter of the period has elapsed even when the pace falls short", async () => {
    contractRows = [ladderContract(1_000_000)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 10_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")

    expect(await missedKinds("2026-10-20T00:00:00Z")).toEqual([])
    expect(await missedKinds("2026-11-01T00:00:00Z")).toEqual(["c-reach"])
  })

  async function tabProgress(contract: Contract, asOf: Date, feed: Date | null) {
    const accrual = contract as unknown as AccrualContract
    return openPeriodTierProgress(
      accrual,
      await loadContractOpenPeriodProjection(accrual, "fac-1", asOf, "accrual"),
      asOf,
      feed,
    )!
  }

  it("alerts on a dormant contract whose vendor stopped buying while the facility feed stays current", async () => {
    contractRows = [ladderContract(1_000_000)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 10_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate("2026-10-15T00:00:00.000Z")
    feedDate = "2026-11-29T00:00:00.000Z"

    expect(await missedKinds("2026-12-01T00:00:00Z")).toEqual(["c-reach"])
  })

  it("alerts on day 84 of a 92-day quarter with $0 spend when the facility feed is current", async () => {
    const contract = ladderContract(100_000)
    contractRows = [contract]
    cogAggRows = []
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate(null)
    feedDate = "2026-12-23T00:00:00.000Z"
    const asOf = new Date("2026-12-25T00:00:00Z")

    const progress = await tabProgress(contract, asOf, new Date(feedDate))
    expect(progress.daysElapsed).toBe(84)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(false)
    expect(await missedKinds(asOf.toISOString())).toEqual(["c-reach"])
  })

  it("alerts when the vendor stopped buying mid-window, pacing on the wall clock", async () => {
    contractRows = [ladderContract(100_000)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 40_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate("2026-11-05T00:00:00.000Z")
    feedDate = "2026-12-20T00:00:00.000Z"

    expect(await missedKinds("2026-12-22T00:00:00Z")).toEqual(["c-reach"])
  })

  it("waits for recent purchase data when the facilities' whole COG feed is older than 14 days", async () => {
    const contract = ladderContract(1_000_000)
    contractRows = [contract]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 10_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate("2026-11-01T00:00:00.000Z")
    feedDate = "2026-11-01T00:00:00.000Z"
    const asOf = new Date("2026-12-01T00:00:00Z")

    expect(await missedKinds(asOf.toISOString())).toEqual([])
    const progress = await tabProgress(contract, asOf, new Date(feedDate))
    expect(progress.reachUnjudgeableReason).toBe("data_stale")
    const html = renderToStaticMarkup(createElement(TierProgressProjectionCard, { progress, spendBasis: "accrual" }))
    expect(html).toContain("Waiting for recent purchase data to project Tier")
    expect(html).toContain("the newest purchase data on file is from")

    feedDate = "2026-11-20T00:00:00.000Z"
    expect(await missedKinds(asOf.toISOString())).toEqual(["c-reach"])
  })

  it("waits for purchase data when the facilities have imported no COG at all", async () => {
    contractRows = [ladderContract(1_000_000)]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 10_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    feedDate = null

    expect(await missedKinds("2026-12-01T00:00:00Z")).toEqual([])
  })

  it("does not overstate the time left when the last purchase was 12 days ago and 7 real days remain", async () => {
    const contract = ladderContract(78_000)
    contractRows = [contract]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 48_000 } }]
    setOpenPeriodStart("2026-12-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate("2026-12-13T00:00:00.000Z")
    feedDate = "2026-12-24T00:00:00.000Z"
    const asOf = new Date("2026-12-25T00:00:00Z")

    const progress = await tabProgress(contract, asOf, new Date(feedDate))
    expect(progress.daysElapsed).toBe(24)
    expect(progress.periodDays - progress.daysElapsed).toBeCloseTo(7, 6)
    expect(progress.reachableThisPeriod).toBe(false)
    expect(await missedKinds(asOf.toISOString())).toEqual(["c-reach"])
  })

  it("paces the alert and the vendor tab through the newest facility feed day", async () => {
    const contract = ladderContract(100_000)
    contractRows = [contract]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 61_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    setOpenPeriodLatestSpendDate("2026-10-31T00:00:00.000Z")
    feedDate = "2026-11-10T00:00:00.000Z"
    const asOf = new Date("2026-11-12T00:00:00Z")

    const progress = await tabProgress(contract, asOf, new Date(feedDate))
    expect(progress.daysElapsed).toBe(41)
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(true)
    expect(await missedKinds(asOf.toISOString())).toEqual([])
  })

  it.each([
    { label: "contract expiration", overrides: { expirationDate: new Date("2026-11-15T00:00:00Z") }, term: {} },
    { label: "term effectiveEnd", overrides: {}, term: { effectiveEnd: new Date("2026-11-15T00:00:00Z") } },
  ])("ends the period at the $label on the vendor tab and in the optimizer alike", async ({ overrides, term }) => {
    const contract = ladderContract(100_000, overrides, term)
    contractRows = [contract]
    cogAggRows = [{ vendorId: "v-reach", _sum: { extendedPrice: 60_000 } }]
    setOpenPeriodStart("2026-10-01T00:00:00.000Z")
    setOpenPeriodEnd("2026-12-31T23:59:59.999Z")
    const asOf = new Date("2026-11-01T00:00:00Z")

    const progress = await tabProgress(contract, asOf, asOf)
    expect(progress.periodEnd).toBe("2026-11-15T23:59:59.999Z")
    expect(progress.reachJudgeable).toBe(true)
    expect(progress.reachableThisPeriod).toBe(false)
    expect(await missedKinds(asOf.toISOString())).toEqual(["c-reach"])
  })
})
