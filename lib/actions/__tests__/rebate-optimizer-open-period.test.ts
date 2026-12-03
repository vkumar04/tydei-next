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
})
