import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  setNoOpenPeriod,
  setOpenPeriodPaying,
  setOpenPeriodSpend,
} from "@/tests/support/open-period-projection-fake"
import {
  opportunityStepKind,
  projectAdditionalSpend,
  summarizeRebateUtilization,
  tierDipNote,
  whatIfPayableAtSpend,
} from "@/lib/rebate-optimizer/what-if"
import { rankOpportunities } from "@/lib/rebate-optimizer/rank-opportunities"
import { evaluateScenario } from "@/components/facility/rebate-optimizer/scenario-math"

type Tier = {
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
}

type Row = {
  id: string
  name: string
  vendorId: string
  status: string
  expirationDate: Date
  currentMarketShare: number | null
  complianceRate: number | null
  vendor: { name: string }
  terms: Array<{
    id: string
    termType: string
    rebateMethod: string | null
    boundaryRule: string | null
    tiers: Tier[]
  }>
}

let contractRows: Row[] = []
let spendByVendor = new Map<string, number>()
let payingByVendor = new Map<string, number>()

vi.mock("@/lib/contracts/open-period-projection", async () =>
  (await import("@/tests/support/open-period-projection-fake")).fakeOpenPeriodProjectionModule(),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: vi.fn(async () => contractRows) },
    contractPricing: { findMany: vi.fn(async () => []) },
    cOGRecord: {
      findFirst: vi.fn(async ({ where }: { where: { transactionDate: { lte: Date } } }) => ({
        transactionDate: where.transactionDate.lte,
      })),
      findMany: vi.fn(async () => []),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ user: { id: "u-1" }, facility: { id: "fac-1", name: "Facility" } })),
}))

vi.mock("@/lib/serialize", () => ({ serialize: (x: unknown) => x }))

function tier(tierNumber: number, spendMin: number, rebateValue: number, rebateType = "percent_of_spend"): Tier {
  return { tierNumber, tierName: null, spendMin, spendMax: null, rebateValue, rebateType }
}

function contract(id: string, vendorId: string, terms: Row["terms"]): Row {
  return {
    id,
    name: id,
    vendorId,
    status: "active",
    expirationDate: new Date("2027-12-31"),
    currentMarketShare: 40,
    complianceRate: null,
    vendor: { name: vendorId },
    terms,
  }
}

const percentLadder = [tier(1, 0, 0.02), tier(2, 500_000, 0.04)]

beforeEach(() => {
  contractRows = []
  spendByVendor = new Map()
  payingByVendor = new Map()
  setOpenPeriodSpend((c) => spendByVendor.get(c.vendorId ?? "") ?? 0)
})

describe("optimizer at the start of an evaluation period", () => {
  it("keeps a contract with no spend yet in the new window, on both optimizer actions", async () => {
    contractRows = [
      contract("arthrex", "v-a", [
        { id: "t-a", termType: "spend_rebate", rebateMethod: "cumulative", boundaryRule: "exclusive", tiers: percentLadder },
      ]),
    ]
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const rows = await getRebateOpportunities()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.currentSpend).toBe(0)
    expect(rows[0]!.nextTier).toBe(2)
    expect(rows[0]!.projectedAdditionalRebate).toBeCloseTo(20_000, 6)
    expect(rows[0]!.whatIf?.share).toBe(1)

    const engine = await import("@/lib/actions/rebate-optimizer-engine")
    const result = await engine.getRebateOpportunities()
    expect(result.droppedContracts).toEqual([])
    expect(result.opportunities).toHaveLength(1)
    expect(evaluateScenario(result.opportunities[0]!, 500_000).rebateDelta).toBeCloseTo(20_000, 6)
  })
})

describe("terms with no open window", () => {
  it("produce no optimizer row, including fixed-rebate ladders", async () => {
    contractRows = [
      contract("closed-fixed", "v-f", [
        {
          id: "t-f",
          termType: "spend_rebate",
          rebateMethod: "cumulative",
          boundaryRule: "exclusive",
          tiers: [tier(1, 0, 10_000, "fixed_rebate"), tier(2, 3_000_000, 17_500, "fixed_rebate")],
        },
      ]),
      contract("closed-share", "v-m", [
        {
          id: "t-m",
          termType: "market_share",
          rebateMethod: "cumulative",
          boundaryRule: "exclusive",
          tiers: [tier(1, 30, 0.01), tier(2, 60, 0.02)],
        },
      ]),
    ]
    spendByVendor.set("v-f", 1_000_000)
    spendByVendor.set("v-m", 200_000)
    setNoOpenPeriod(["closed-fixed", "closed-share"])
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    expect(await getRebateOpportunities()).toEqual([])
  })
})

describe("fully carved contract (paid share 0)", () => {
  beforeEach(() => {
    contractRows = [
      contract("smith-nephew", "v-sn", [
        { id: "t-sn", termType: "spend_rebate", rebateMethod: "cumulative", boundaryRule: "exclusive", tiers: percentLadder },
      ]),
    ]
    spendByVendor.set("v-sn", 250_000)
    payingByVendor.set("v-sn", 0)
    setOpenPeriodPaying((c) => payingByVendor.get(c.vendorId ?? "") ?? 0)
  })

  it("shows $0 uplift and $0 missed on the optimizer and in every client what-if", async () => {
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [opp] = await getRebateOpportunities()
    expect(opp!.whatIf?.share).toBe(0)
    expect(opp!.currentRebate).toBe(0)
    expect(opp!.projectedAdditionalRebate).toBe(0)
    expect(projectAdditionalSpend(opp!, 500_000)?.increase).toBe(0)
    expect(whatIfPayableAtSpend(opp!.whatIf!, 900_000).payable).toBe(0)
    const summary = summarizeRebateUtilization([opp!])
    expect(summary.missedRebate).toBe(0)
    expect(summary.maxPossibleRebate).toBe(0)

  })

  it("is not offered as an opportunity: the engine drops it and the tier list labels the step", async () => {
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [opp] = await getRebateOpportunities()
    expect(opp!.spendGap).toBeGreaterThan(0)
    expect(opportunityStepKind(opp!)).toBe("no_payable_step")
    expect(rankOpportunities([opp!])).toEqual([])

    const engine = await import("@/lib/actions/rebate-optimizer-engine")
    const result = await engine.getRebateOpportunities()
    expect(result.opportunities).toEqual([])
    expect(result.rankedAlerts).toEqual([])
    expect(result.droppedContracts).toEqual([
      expect.objectContaining({ contractId: "smith-nephew", reason: "NO_ADDITIONAL_REBATE" }),
    ])
  })

  it("comes back as an engine opportunity once part of the spend pays", async () => {
    payingByVendor.set("v-sn", 100_000)
    const engine = await import("@/lib/actions/rebate-optimizer-engine")
    const result = await engine.getRebateOpportunities()
    expect(result.droppedContracts).toEqual([])
    expect(result.opportunities[0]!.additionalRebate).toBeCloseTo((20_000 - 5_000) * 0.4, 6)
    const scenario = evaluateScenario(result.opportunities[0]!, 600_000)
    expect(scenario.rebateDelta).toBeGreaterThan(0)
  })

  it("scales a partly carved contract's what-if by its paid share", async () => {
    payingByVendor.set("v-sn", 100_000)
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [opp] = await getRebateOpportunities()
    expect(opp!.whatIf?.share).toBeCloseTo(0.4, 9)
    expect(opp!.projectedAdditionalRebate).toBeCloseTo((20_000 - 5_000) * 0.4, 6)
    expect(projectAdditionalSpend(opp!, 250_000)?.increase).toBeCloseTo((20_000 - 5_000) * 0.4, 6)
    expect(summarizeRebateUtilization([opp!]).missedRebate).toBeCloseTo((10_000 - 5_000) * 0.4, 6)
  })
})

describe("a flat next tier: every surface targets the same later tier that pays more", () => {
  const flatNext = [
    tier(1, 0, 5_000, "fixed_rebate"),
    tier(2, 100_000, 5_000, "fixed_rebate"),
    tier(3, 110_000, 20_000, "fixed_rebate"),
  ]
  const NOW = new Date("2026-07-01T00:00:00.000Z")

  async function surfaces(tiers: Tier[], spend: number) {
    contractRows = [
      contract("flat", "v-flat", [
        { id: "t-flat", termType: "spend_rebate", rebateMethod: "cumulative", boundaryRule: "exclusive", tiers },
      ]),
    ]
    spendByVendor.set("v-flat", spend)
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const list = await getRebateOpportunities()
    const engine = await (await import("@/lib/actions/rebate-optimizer-engine")).getRebateOpportunities()
    const { loadContractOpenPeriodProjection } = await import("@/lib/contracts/open-period-projection")
    const { openPeriodTierProgress } = await import("@/lib/contracts/open-period-tier-progress")
    const accrualContract = {
      ...contractRows[0]!,
      effectiveDate: new Date("2024-01-01T00:00:00.000Z"),
    } as unknown as Parameters<typeof openPeriodTierProgress>[0] &
      Parameters<typeof loadContractOpenPeriodProjection>[0]
    const projection = await loadContractOpenPeriodProjection(accrualContract, "fac-1", NOW, "accrual")
    const card = openPeriodTierProgress(accrualContract, projection, NOW, NOW)!
    const { loadOpenPeriodTierBasis } = await import("@/lib/alerts/synthesize-persist")
    const { synthesizeAlertsForFacility } = await import("@/lib/alerts/synthesizer")
    const basis = (await loadOpenPeriodTierBasis("fac-1", NOW)).basis.get("flat")!
    const alerts = synthesizeAlertsForFacility({
      facilityId: "fac-1",
      cogRecords: [],
      rebates: [],
      existingAlerts: [],
      contracts: [
        {
          id: "flat",
          name: "flat",
          status: "active",
          expirationDate: new Date("2027-12-31"),
          annualValue: 0,
          vendorId: "v-flat",
          vendorName: "v-flat",
          currentSpend: basis.tierSpend,
          nextStepPayable: basis.nextStepPayable,
          targetTierNumber: basis.targetTierNumber,
          tiers: tiers.map((t) => ({
            tierNumber: t.tierNumber,
            spendMin: t.spendMin,
            spendMax: null,
            rebateValue: t.rebateValue,
            rebateType: t.rebateType,
          })),
          tierPeriodEnd: new Date(basis.periodEnd),
        },
      ],
    } as Parameters<typeof synthesizeAlertsForFacility>[0])
    return {
      list,
      ranked: rankOpportunities(list),
      engine,
      card,
      tierAlerts: alerts.toCreate.filter((a) => a.alertType === "tier_threshold"),
    }
  }

  it("the tier list, the ranked list, the engine, the Calculations card and the tier alert agree on Tier 3", async () => {
    const s = await surfaces(flatNext, 95_000)
    const [row] = s.list
    const [opp] = s.engine.opportunities

    expect(s.engine.droppedContracts).toEqual([])
    expect([row!.nextTier, opp!.nextTierNumber, s.card.nextTierNumber]).toEqual([3, 3, 3])
    expect([row!.spendGap, opp!.spendNeeded, s.card.spendGap]).toEqual([15_000, 15_000, 15_000])
    expect(row!.projectedAdditionalRebate).toBeGreaterThan(0)
    expect(opp!.additionalRebate).toBeCloseTo(row!.projectedAdditionalRebate, 6)
    expect(s.card.additional).toBeCloseTo(row!.projectedAdditionalRebate, 6)
    expect([opportunityStepKind(row!), s.card.stepKind]).toEqual(["payable_step", "payable_step"])
    expect(s.ranked.map((o) => o.nextTier)).toEqual([3])
    expect([row!.dip, opp!.dip, s.card.dip]).toEqual([null, null, null])

    expect(s.tierAlerts).toHaveLength(1)
    expect(s.tierAlerts[0]!.metadata).toMatchObject({
      target_tier: 3,
      tier_threshold: 110_000,
      amount_needed: 15_000,
    })
    expect(s.tierAlerts[0]!.title).toContain("Tier 3")
  })

  it("a ladder that never pays more is a no-payable step on every surface, pointing at the next tier", async () => {
    const flat = [
      tier(1, 0, 5_000, "fixed_rebate"),
      tier(2, 100_000, 5_000, "fixed_rebate"),
      tier(3, 110_000, 5_000, "fixed_rebate"),
    ]
    const s = await surfaces(flat, 95_000)
    expect(s.list[0]!.nextTier).toBe(2)
    expect(opportunityStepKind(s.list[0]!)).toBe("no_payable_step")
    expect(s.card).toMatchObject({ nextTierNumber: 2, stepKind: "no_payable_step" })
    expect(s.ranked).toEqual([])
    expect(s.engine.opportunities).toEqual([])
    expect(s.engine.droppedContracts.map((d) => d.reason)).toEqual(["NO_ADDITIONAL_REBATE"])
    expect(s.tierAlerts).toEqual([])
  })

  it("a ladder with a dip targets the tier after it and every surface carries the same warning", async () => {
    const dip = [tier(1, 0, 0.05), tier(2, 100_000, 0.02), tier(3, 200_000, 0.06)]
    const s = await surfaces(dip, 60_000)
    const expected = { tierNumber: 2, threshold: 100_000, payable: 2_000, shortfall: 1_000 }
    const [row] = s.list
    const [opp] = s.engine.opportunities
    expect([row!.nextTier, opp!.nextTierNumber, s.card.nextTierNumber]).toEqual([3, 3, 3])
    expect(row!.projectedAdditionalRebate).toBeCloseTo(200_000 * 0.06 - 60_000 * 0.05, 6)
    for (const found of [row!.dip, opp!.dip, s.card.dip]) {
      expect(found).toMatchObject({ tierNumber: 2, threshold: 100_000, bandEnd: 200_000 })
      expect(found!.payable).toBeCloseTo(expected.payable, 6)
      expect(found!.shortfall).toBeCloseTo(expected.shortfall, 6)
    }
    expect(tierDipNote(row!.dip!, row!.nextTier, row!.nextTierThreshold)).toBe(
      "Tier 2 pays less than today: spend between $100,000 and $200,000 earns as little as $2,000, $1,000 below the current rebate, until Tier 3 is reached.",
    )
  })

  it("when several tiers are skipped and only the first dips, the warning names that band alone", async () => {
    const ladder = [
      tier(1, 0, 0.05),
      tier(2, 100_000, 0.02),
      tier(3, 150_000, 0.02),
      tier(4, 300_000, 0.06),
    ]
    const s = await surfaces(ladder, 60_000)
    const [row] = s.list
    const [opp] = s.engine.opportunities
    expect([row!.nextTier, opp!.nextTierNumber, s.card.nextTierNumber]).toEqual([4, 4, 4])
    for (const found of [row!.dip, opp!.dip, s.card.dip]) {
      expect(found).toMatchObject({ tierNumber: 2, threshold: 100_000, bandEnd: 150_000 })
    }
    expect(tierDipNote(row!.dip!, row!.nextTier, row!.nextTierThreshold)).toBe(
      "Tier 2 pays less than today: spend between $100,000 and $150,000 earns as little as $2,000, $1,000 below the current rebate. The first tier that pays more than today is Tier 4, at $300,000.",
    )
  })
})

describe("non-ladder spend terms: calculator header and what-if share one payout function", () => {
  it.each([
    ["tie_in", 300_000, 8_000, 16_000],
    ["carve_out", 150_000, 4_000, 8_000],
  ])("%s marginal term", async (termType, paying, currentRebate, atNextTier) => {
    contractRows = [
      contract(`c-${termType}`, "v-t", [
        {
          id: `t-${termType}`,
          termType,
          rebateMethod: "marginal",
          boundaryRule: "exclusive",
          tiers: [tier(1, 0, 0.02), tier(2, 200_000, 0.04), tier(3, 500_000, 0.05)],
        },
      ]),
    ]
    spendByVendor.set("v-t", 300_000)
    payingByVendor.set("v-t", paying)
    setOpenPeriodPaying((c) => payingByVendor.get(c.vendorId ?? "") ?? 0)
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [row] = await getRebateOpportunities()
    expect(row!.currentSpend).toBe(300_000)
    expect(row!.nextTier).toBe(3)
    expect(row!.currentRebate).toBeCloseTo(currentRebate, 6)
    expect(row!.projectedAdditionalRebate).toBeCloseTo(atNextTier - currentRebate, 6)
    expect(whatIfPayableAtSpend(row!.whatIf!, row!.currentSpend).payable).toBeCloseTo(row!.currentRebate, 6)
    const step = projectAdditionalSpend(row!, 100_000)!
    expect(step.newRebate).toBeCloseTo(row!.currentRebate + step.increase, 6)
  })

  it("a tie-in ladder with a flat next tier targets the later tier that pays more", async () => {
    contractRows = [
      contract("c-flat-tie-in", "v-t", [
        {
          id: "t-flat-tie-in",
          termType: "tie_in",
          rebateMethod: "cumulative",
          boundaryRule: "exclusive",
          tiers: [
            tier(1, 0, 5_000, "fixed_rebate"),
            tier(2, 200_000, 5_000, "fixed_rebate"),
            tier(3, 500_000, 20_000, "fixed_rebate"),
          ],
        },
      ]),
    ]
    spendByVendor.set("v-t", 150_000)
    const { getRebateOpportunities } = await import("@/lib/actions/rebate-optimizer")
    const [row] = await getRebateOpportunities()
    expect(row!.currentTier).toBe(1)
    expect(row!.nextTier).toBe(3)
    expect(row!.nextTierThreshold).toBe(500_000)
    expect(row!.spendGap).toBe(350_000)
    expect(row!.projectedAdditionalRebate).toBeGreaterThan(0)
    expect(opportunityStepKind(row!)).toBe("payable_step")
    expect(rankOpportunities([row!])).toHaveLength(1)
  })
})
