import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { findFirstMock, cogAggMock, periodAggMock } = vi.hoisted(() => ({
  findFirstMock: vi.fn(),
  cogAggMock: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
  periodAggMock: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: findFirstMock,
      findMany: vi.fn(async () => {
        const row = (await findFirstMock.mock.results.at(-1)?.value) as
          | Record<string, unknown>
          | undefined
        return row
          ? [{ ...row, facilityId: "fac-1", totalValue: 0, payments: [], creditEntries: [] }]
          : []
      }),
    },
    rebate: {
      findMany: vi.fn(async () => {
        const row = (await findFirstMock.mock.results.at(-1)?.value) as
          | {
              id: string
              contractType: string
              vendorId: string
              rebates: Array<{ id: string; collectionDate: Date | null; rebateCollected: number }>
            }
          | undefined
        return (row?.rebates ?? []).map((r) => ({
          ...r,
          rebateEarned: r.rebateCollected,
          payPeriodEnd: r.collectionDate,
          contract: {
            id: row!.id,
            contractType: row!.contractType,
            tieInCapitalContractId: null,
            vendorId: row!.vendorId,
            facilityId: "fac-1",
          },
        }))
      }),
    },
    cOGRecord: { aggregate: cogAggMock, groupBy: vi.fn(async () => []) },
    contractPeriod: { aggregate: periodAggMock, groupBy: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))

import { getContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("getContractCapitalSchedule (Wave A)", () => {
  it("returns an empty, well-formed shape when the contract has no capital term", async () => {
    findFirstMock.mockResolvedValueOnce({
      id: "c-1",
      contractType: "tie_in",
      vendorId: "v-1",
      effectiveDate: new Date("2026-01-01"),
      capitalCost: null,
      interestRate: null,
      termMonths: null,
      paymentCadence: null,
      amortizationShape: "symmetrical",
      amortizationRows: [],
      rebates: [],
      terms: [],
    })

    const r = await getContractCapitalSchedule("c-1")

    expect(r.hasSchedule).toBe(false)
    expect(r.schedule).toEqual([])
    expect(r.remainingBalance).toBe(0)
    expect(r.paidToDate).toBe(0)
    expect(r.rebateAppliedToCapital).toBe(0)
    expect(r.projectedEndOfTermBalance).toBeNull()
  })

  it("returns remaining balance, paid to date, and projected end-of-term balance for a 12-month monthly schedule", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"))
    const effectiveDate = new Date("2026-03-15T12:00:00Z")

    findFirstMock.mockResolvedValueOnce({
      id: "c-1",
      name: "Test Tie-In",
      contractType: "tie_in",
      vendorId: "v-1",
      effectiveDate,
      amortizationShape: "symmetrical",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-1",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 12_000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 12,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [
        {
          id: "r-0",
          collectionDate: new Date("2025-01-15"),
          rebateCollected: 1000,
        },
        {
          id: "r-1",
          collectionDate: new Date("2025-02-15"),
          rebateCollected: 1000,
        },
        {
          id: "r-2",
          collectionDate: new Date("2025-03-15"),
          rebateCollected: 1000,
        },
      ],
      terms: [],
    })

    const r = await getContractCapitalSchedule("c-1")

    expect(r.hasSchedule).toBe(true)
    expect(r.schedule).toHaveLength(12)
    expect(r.schedule[0]!.principalDue).toBeCloseTo(1000, 2)
    expect(r.schedule[0]!.amortizationDue).toBeCloseTo(1000, 2)
    expect(r.elapsedPeriods).toBe(3)
    expect(r.paidToDate).toBeCloseTo(3000, 2)
    expect(r.rebateAppliedToCapital).toBeCloseTo(3000, 2)
    expect(r.remainingBalance).toBeCloseTo(9000, 2)
    expect(r.projectedEndOfTermBalance).not.toBeNull()
    expect(r.projectedEndOfTermBalance).toBeLessThanOrEqual(remainingFloor(r.remainingBalance))
  })

  function remainingFloor(n: number): number {
    return n
  }

  it("uses persisted ContractAmortizationSchedule rows when present", async () => {
    const effectiveDate = new Date()
    effectiveDate.setMonth(effectiveDate.getMonth() - 1)

    findFirstMock.mockResolvedValueOnce({
      id: "c-1",
      name: "Custom",
      contractType: "tie_in",
      vendorId: "v-1",
      effectiveDate,
      amortizationShape: "custom",
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-1",
          description: "Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 1000,
          initialSales: 0,
          interestRate: 0,
          termMonths: 2,
          paymentType: "variable",
          paymentCadence: "monthly",
        },
      ],
      amortizationRows: [
        {
          periodNumber: 1,
          openingBalance: 1000,
          interestCharge: 0,
          principalDue: 500,
          amortizationDue: 500,
          closingBalance: 500,
        },
        {
          periodNumber: 2,
          openingBalance: 500,
          interestCharge: 0,
          principalDue: 500,
          amortizationDue: 500,
          closingBalance: 0,
        },
      ],
      rebates: [
        {
          id: "r-0",
          collectionDate: new Date("2025-01-15"),
          rebateCollected: 500,
        },
      ],
      terms: [],
    })

    const r = await getContractCapitalSchedule("c-1")

    expect(r.hasSchedule).toBe(true)
    expect(r.schedule).toHaveLength(2)
    expect(r.schedule[0]!.principalDue).toBe(500)
    expect(r.paidToDate).toBe(500)
    expect(r.remainingBalance).toBe(500)
  })
})
