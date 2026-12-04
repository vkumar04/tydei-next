import { describe, it, expect, vi, beforeEach } from "vitest"
import { computeMinAnnualShortfall } from "@/lib/contracts/min-annual-shortfall"
import { computeCapitalRetirementNeeded } from "@/lib/contracts/capital-retirement-needed"

type TermRow = {
  minimumPurchaseCommitment: number | null
  rebateMethod: string
  tiers: Array<{
    tierNumber: number
    spendMin: number
    spendMax: number | null
    rebateValue: number
    rebateType: string
  }>
}

type ContractRow = {
  id: string
  name?: string
  contractType: string
  vendorId: string
  effectiveDate: Date
  amortizationShape: string
  amortizationRows: Array<unknown>
  capitalLineItems: Array<{
    id: string
    contractId: string
    description: string
    itemNumber: string | null
    serialNumber: string | null
    contractTotal: number
    initialSales: number
    interestRate: number
    termMonths: number
    paymentType: string
    paymentCadence: string
  }>
  rebates: Array<{ collectionDate: Date | null; rebateCollected: number }>
  terms: TermRow[]
}

let contractRow: ContractRow | null = null
let cogAggValue = 0
let cogVendorAggValue = 0
let periodAggValue = 0

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: vi.fn(async () => contractRow),
    },
    cOGRecord: {
      aggregate: vi.fn(async (args: { where: { contractId?: string } }) => ({
        _sum: {
          extendedPrice: args.where.contractId ? cogAggValue : cogVendorAggValue,
        },
      })),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: periodAggValue } })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

beforeEach(() => {
  vi.clearAllMocks()
  contractRow = null
  cogAggValue = 0
  cogVendorAggValue = 0
  periodAggValue = 0
})

describe("tie-in min-annual + retirement integration", () => {
  it("surfaces the rolling-12 shortfall + retirement math (Charles iMessage 2026-04-20)", async () => {
    const CAPITAL = 300_000
    const MIN_ANNUAL = 400_000
    const ROLLING12 = 312_056
    const COLLECTED_REBATE = 30_000
    const TIER_PERCENT = 5
    const TERM_MONTHS = 60

    contractRow = {
      id: "c-tiein-w1yd",
      contractType: "tie_in",
      vendorId: "v-test",
      effectiveDate: (() => {
        const d = new Date()
        d.setMonth(d.getMonth() - 30)
        return d
      })(),
      amortizationShape: "symmetrical",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-1",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: CAPITAL,
          initialSales: 0,
          interestRate: 0.05,
          termMonths: TERM_MONTHS,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [
        {
          rebateCollected: COLLECTED_REBATE,
          collectionDate: new Date("2025-01-15"),
        },
      ],
      terms: [
        {
          minimumPurchaseCommitment: MIN_ANNUAL,
          rebateMethod: "cumulative",
          tiers: [
            {
              tierNumber: 1,
              spendMin: 0,
              spendMax: null,
              rebateValue: 0.05,
              rebateType: "percent_of_spend",
            },
          ],
        },
      ],
    }
    cogAggValue = ROLLING12

    const { getContractCapitalSchedule } = await import(
      "@/lib/actions/contracts/tie-in"
    )
    const result = await getContractCapitalSchedule("c-tiein-w1yd")

    expect(result.contractType).toBe("tie_in")
    expect(result.minAnnualPurchase).toBe(MIN_ANNUAL)
    expect(result.rolling12Spend).toBe(ROLLING12)
    expect(result.currentTierPercent).toBe(TIER_PERCENT)
    expect(result.capitalCost).toBe(CAPITAL)
    expect(result.rebateAppliedToCapital).toBe(COLLECTED_REBATE)
    expect(result.monthsRemaining).toBeGreaterThan(0)

    const shortfall = computeMinAnnualShortfall(
      result.rolling12Spend,
      result.minAnnualPurchase,
    )
    expect(shortfall.met).toBe(false)
    expect(shortfall.gap).toBe(MIN_ANNUAL - ROLLING12)

    const retirement = computeCapitalRetirementNeeded({
      capitalAmount: result.capitalCost,
      rebatesApplied: result.rebateAppliedToCapital,
      monthsRemaining: result.monthsRemaining,
      rebatePercent: result.currentTierPercent,
    })
    expect(retirement.remainingCapital).toBe(CAPITAL - COLLECTED_REBATE)
    expect(retirement.annualSpendNeeded).not.toBeNull()
    expect(retirement.annualSpendNeeded).toBeGreaterThan(0)
  })

  it("reads matched contract-wide spend only, with no vendor-wide or period fallback", async () => {
    contractRow = {
      id: "c-tiein-unmatched",
      contractType: "tie_in",
      vendorId: "v-test",
      effectiveDate: (() => {
        const d = new Date()
        d.setMonth(d.getMonth() - 6)
        return d
      })(),
      amortizationShape: "symmetrical",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-tiein-unmatched",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 100_000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 36,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [],
      terms: [
        {
          minimumPurchaseCommitment: 250_000,
          rebateMethod: "cumulative",
          tiers: [],
        },
      ],
    }
    cogAggValue = 0
    cogVendorAggValue = 500_000
    periodAggValue = 200_000

    const { prisma } = await import("@/lib/db")
    const { getContractCapitalSchedule } = await import(
      "@/lib/actions/contracts/tie-in"
    )
    const result = await getContractCapitalSchedule("c-tiein-unmatched")

    expect(result.rolling12Spend).toBe(0)
    expect(computeMinAnnualShortfall(result.rolling12Spend, result.minAnnualPurchase).gap).toBe(
      250_000,
    )
    const calls = vi.mocked(prisma.cOGRecord.aggregate).mock.calls
    expect(calls).toHaveLength(1)
    const where = calls[0]![0].where as Record<string, unknown>
    expect(where.contractId).toBe("c-tiein-unmatched")
    expect(where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(where.facilityId).toBe("fac-test")
    expect(where).not.toHaveProperty("vendorId")
    expect(vi.mocked(prisma.contractPeriod.aggregate)).not.toHaveBeenCalled()
  })
})
