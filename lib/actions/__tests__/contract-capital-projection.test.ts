import { describe, it, expect, vi, beforeEach } from "vitest"

type RebateRow = {
  collectionDate: Date | string | null
  rebateCollected: number
}
type ContractRow = {
  id: string
  name?: string
  contractType: string
  effectiveDate: Date
  expirationDate: Date | null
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
  rebates: RebateRow[]
}

let contractRow: ContractRow | null = null
let rebateSumTrailing90 = 0

function rowWithIds() {
  if (!contractRow) return null
  return {
    ...contractRow,
    tieInCapitalContractId: null,
    vendorId: "v-1",
    facilityId: "fac-test",
    totalValue: 0,
    payments: [],
    creditEntries: [],
    rebates: contractRow.rebates.map((r, i) => ({ id: `r-${i}`, ...r })),
  }
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: vi.fn(async () => rowWithIds()),
      findMany: vi.fn(async () => {
        const row = rowWithIds()
        return row ? [row] : []
      }),
    },
    rebate: {
      aggregate: vi.fn(async () => ({
        _sum: { rebateEarned: rebateSumTrailing90 },
      })),
      findMany: vi.fn(async () => {
        const row = rowWithIds()
        if (!row) return []
        return row.rebates.map((r) => ({
          ...r,
          rebateEarned: r.rebateCollected,
          payPeriodEnd: r.collectionDate,
          contract: {
            id: row.id,
            contractType: row.contractType,
            tieInCapitalContractId: null,
            vendorId: row.vendorId,
            facilityId: row.facilityId,
          },
        }))
      }),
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
  contractOwnershipWhere: (id: string) => ({ id }),
}))

import { getContractCapitalProjection } from "@/lib/actions/contracts/tie-in"

beforeEach(() => {
  vi.clearAllMocks()
  contractRow = null
  rebateSumTrailing90 = 0
})

describe("getContractCapitalProjection", () => {
  it("returns hasProjection=false when the contract has no tie-in term", async () => {
    contractRow = {
      id: "c-1",
      name: "No Capital",
      contractType: "tie_in",
      effectiveDate: new Date(),
      expirationDate: null,
      capitalLineItems: [],
      rebates: [],
    }
    const result = await getContractCapitalProjection("c-1")
    expect(result.hasProjection).toBe(false)
    expect(result.projectedMonthsToPayoff).toBeNull()
  })

  it("computes monthly paydown from trailing-90-day rebate stream", async () => {
    const today = new Date()
    const effective = new Date(today)
    effective.setMonth(effective.getMonth() - 30)
    const expiration = new Date(today)
    expiration.setMonth(expiration.getMonth() + 30)

    contractRow = {
      id: "c-1",
      name: "Tie-In",
      contractType: "tie_in",
      effectiveDate: effective,
      expirationDate: expiration,
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-1",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 1_200_000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 60,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [
        {
          collectionDate: new Date(today.getTime() - 60 * 24 * 60 * 60 * 1000),
          rebateCollected: 600_000,
        },
      ],
    }
    rebateSumTrailing90 = 30_000

    const result = await getContractCapitalProjection("c-1")

    expect(result.hasProjection).toBe(true)
    expect(result.monthlyPaydownRun).toBeCloseTo(10_000, 2)

    expect(result.remainingBalance).toBeCloseTo(600_000, 0)

    expect(result.projectedMonthsToPayoff).toBe(60)
    expect(result.projectedEndOfTermBalance).toBeGreaterThan(290_000)
    expect(result.projectedEndOfTermBalance).toBeLessThan(310_000)
    expect(result.paidOffBeforeTermEnd).toBe(false)
  })

  it("edge case: zero rebates → projectedMonthsToPayoff is null", async () => {
    const today = new Date()
    const effective = new Date(today)
    effective.setMonth(effective.getMonth() - 12)
    const expiration = new Date(today)
    expiration.setMonth(expiration.getMonth() + 12)

    contractRow = {
      id: "c-2",
      name: "Zero-rebate",
      contractType: "tie_in",
      effectiveDate: effective,
      expirationDate: expiration,
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-2",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 500_000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 24,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [],
    }
    rebateSumTrailing90 = 0

    const result = await getContractCapitalProjection("c-2")
    expect(result.hasProjection).toBe(true)
    expect(result.monthlyPaydownRun).toBe(0)
    expect(result.projectedMonthsToPayoff).toBeNull()
    expect(result.paidOffBeforeTermEnd).toBe(false)
  })

  it("edge case: high run-rate pays off before term end → balance=0 + flag", async () => {
    const today = new Date()
    const effective = new Date(today)
    effective.setMonth(effective.getMonth() - 6)
    const expiration = new Date(today)
    expiration.setMonth(expiration.getMonth() + 12)

    contractRow = {
      id: "c-3",
      name: "High Run-Rate",
      contractType: "tie_in",
      effectiveDate: effective,
      expirationDate: expiration,
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-3",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 120_000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 24,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [],
    }
    rebateSumTrailing90 = 300_000

    const result = await getContractCapitalProjection("c-3")
    expect(result.hasProjection).toBe(true)
    expect(result.monthlyPaydownRun).toBeCloseTo(100_000, 2)
    expect(result.projectedEndOfTermBalance).toBe(0)
    expect(result.paidOffBeforeTermEnd).toBe(true)
  })
})
