import { describe, it, expect, vi, beforeEach } from "vitest"
import { sumRebateAppliedToCapital } from "@/lib/contracts/rebate-capital-filter"

const FIXTURE_CONTRACT_ID = "c-tiein-parity"
const FIXTURE_CAPITAL = 500_000

type RebateRow = {
  id: string
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date | null
  collectionDate: Date | null
}

const FIXTURE_REBATES: RebateRow[] = [
  {
    id: "r-1-collected",
    rebateEarned: 50_000,
    rebateCollected: 50_000,
    payPeriodEnd: new Date("2025-03-31"),
    collectionDate: new Date("2025-04-15"),
  },
  {
    id: "r-2-collected",
    rebateEarned: 75_000,
    rebateCollected: 75_000,
    payPeriodEnd: new Date("2025-06-30"),
    collectionDate: new Date("2025-07-20"),
  },
  {
    id: "r-3-collected",
    rebateEarned: 70_124,
    rebateCollected: 70_124,
    payPeriodEnd: new Date("2025-09-30"),
    collectionDate: new Date("2025-10-15"),
  },
  {
    id: "r-4-uncollected",
    rebateEarned: 19_280,
    rebateCollected: 0,
    payPeriodEnd: new Date("2026-03-31"),
    collectionDate: null,
  },
]

const EXPECTED_APPLIED_TO_CAPITAL = 195_124

let contractRow: {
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
  rebates: Array<{
    id: string
    collectionDate: Date | null
    rebateCollected: number
  }>
  terms: Array<{
    minimumPurchaseCommitment: number | null
    rebateMethod: string
    tiers: Array<{
      tierNumber: number
      spendMin: number
      spendMax: number | null
      rebateValue: number
      rebateType: string
    }>
  }>
} | null = null

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async () => contractRow),
      findMany: vi.fn(async () =>
        contractRow
          ? [
              {
                id: contractRow.id,
                vendorId: contractRow.vendorId,
                facilityId: "fac-test",
                contractType: contractRow.contractType,
                totalValue: FIXTURE_CAPITAL,
                capitalLineItems: contractRow.capitalLineItems,
                payments: [],
                creditEntries: [],
              },
            ]
          : [],
      ),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async () => []),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
      groupBy: vi.fn(async () => []),
    },
    rebate: {
      findMany: vi.fn(async (args: { where: { contract?: { OR?: unknown } } }) =>
        contractRow && args.where.contract?.OR
          ? contractRow.rebates.map((r) => ({
              ...r,
              rebateEarned: r.rebateCollected,
              payPeriodEnd: r.collectionDate,
              contract: {
                id: contractRow!.id,
                contractType: contractRow!.contractType,
                tieInCapitalContractId: null,
                vendorId: contractRow!.vendorId,
                facilityId: "fac-test",
              },
            }))
          : [],
      ),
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
  contractOwnershipWhere: vi.fn((id: string, _fid: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

beforeEach(() => {
  vi.clearAllMocks()
  contractRow = null
})

describe("tie-in capital-applied parity (W1.Y-C)", () => {
  it("tie-in capital-applied reconciles across surfaces (Charles iMessage 2026-04-20)", async () => {
    const appliedFromHelper = sumRebateAppliedToCapital(
      FIXTURE_REBATES,
      "tie_in",
    )
    expect(appliedFromHelper).toBe(EXPECTED_APPLIED_TO_CAPITAL)

    contractRow = {
      id: FIXTURE_CONTRACT_ID,
      name: "Fixture",
      contractType: "tie_in",
      effectiveDate: new Date("2024-01-01"),
      amortizationShape: "symmetric",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: FIXTURE_CONTRACT_ID,
          description: "Fixture Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: FIXTURE_CAPITAL,
          initialSales: 0,
          interestRate: 0.05,
          termMonths: 60,
          paymentType: "fixed",
          paymentCadence: "quarterly",
        },
      ],
      rebates: FIXTURE_REBATES.map((r) => ({
        id: r.id,
        collectionDate: r.collectionDate,
        rebateCollected: r.rebateCollected,
      })),
      vendorId: "v-test",
      terms: [],
    }

    const { getContractCapitalSchedule } = await import(
      "@/lib/actions/contracts/tie-in"
    )
    const result = await getContractCapitalSchedule(FIXTURE_CONTRACT_ID)

    expect(result.rebateAppliedToCapital).toBe(EXPECTED_APPLIED_TO_CAPITAL)
    expect(result.paidToDate).toBe(EXPECTED_APPLIED_TO_CAPITAL)
    expect(result.paidToDate).toBe(appliedFromHelper)

    expect(result.remainingBalance).toBe(
      FIXTURE_CAPITAL - EXPECTED_APPLIED_TO_CAPITAL,
    )
  })

  it("capital row with line items + own rebates: paidToDate equals own.rebates collected sum", async () => {
    contractRow = {
      id: FIXTURE_CONTRACT_ID,
      name: "Capital",
      contractType: "capital",
      effectiveDate: new Date("2024-01-01"),
      amortizationShape: "symmetric",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: FIXTURE_CONTRACT_ID,
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: FIXTURE_CAPITAL,
          initialSales: 0,
          interestRate: 0.05,
          termMonths: 60,
          paymentType: "fixed",
          paymentCadence: "quarterly",
        },
      ],
      rebates: FIXTURE_REBATES.map((r) => ({
        id: r.id,
        collectionDate: r.collectionDate,
        rebateCollected: r.rebateCollected,
      })),
      vendorId: "v-test",
      terms: [],
    }

    const { getContractCapitalSchedule } = await import(
      "@/lib/actions/contracts/tie-in"
    )
    const result = await getContractCapitalSchedule(FIXTURE_CONTRACT_ID)

    expect(result.rebateAppliedToCapital).toBe(EXPECTED_APPLIED_TO_CAPITAL)
    expect(result.paidToDate).toBe(EXPECTED_APPLIED_TO_CAPITAL)
  })
})
