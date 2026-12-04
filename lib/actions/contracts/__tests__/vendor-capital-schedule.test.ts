import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({
  findFirstMock: vi.fn(),
  findManyRebateMock: vi.fn().mockResolvedValue([]),
  cogAggregateMock: vi.fn(async (args: { where: Record<string, unknown> }) => ({
    _sum: { extendedPrice: args.where.contractId ? 12_345 : 0 },
  })),
}))

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: undefined,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirst: mocks.findFirstMock, findMany: vi.fn(async () => []) },
    rebate: { findMany: mocks.findManyRebateMock },
    cOGRecord: { aggregate: mocks.cogAggregateMock },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { paymentActual: 0 } })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: "v-test", name: "Test Vendor" },
    user: { id: "u-1" },
  })),
}))

const { findFirstMock, findManyRebateMock, cogAggregateMock } = mocks

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T): T => x,
}))

import { getVendorContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"

describe("getVendorContractCapitalSchedule (Charles audit suggestion #3)", () => {
  beforeEach(() => {
    findFirstMock.mockReset()
    findManyRebateMock.mockReset().mockResolvedValue([])
  })

  it("returns the schedule when the vendor owns the contract", async () => {
    findFirstMock.mockResolvedValue({
      id: "c-1",
      name: "Test Tie-In",
      contractType: "tie_in",
      vendorId: "v-test",
      facilityId: "f-1",
      contractFacilities: [{ facilityId: "f-2" }],
      effectiveDate: new Date("2025-01-01"),
      amortizationShape: "symmetrical",
      amortizationRows: [],
      capitalLineItems: [
        {
          id: "li-1",
          contractId: "c-1",
          description: "Test Equipment",
          itemNumber: null,
          serialNumber: null,
          contractTotal: 100000,
          initialSales: 20000,
          interestRate: 0.05,
          termMonths: 60,
          paymentType: "fixed",
          paymentCadence: "monthly",
        },
      ],
      rebates: [],
    })

    const result = await getVendorContractCapitalSchedule("c-1")

    expect(result.hasSchedule).toBe(true)
    expect(result.capitalCost).toBe(100000)
    expect(result.downPayment).toBe(20000)
    expect(result.financedPrincipal).toBe(80000)
    expect(result.schedule.length).toBe(60)
    expect(result.rolling12Spend).toBe(12_345)
    const cogWhere = cogAggregateMock.mock.calls[0]![0].where
    expect(cogWhere.contractId).toBe("c-1")
    expect(cogWhere.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(cogWhere.facilityId).toEqual({ in: ["f-1", "f-2"] })
    expect(cogWhere).not.toHaveProperty("vendorId")
    expect(findFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: "c-1" },
            { vendorId: "v-test" },
          ],
        },
      }),
    )
  })

  it("returns the empty shape (hasSchedule=false) for a contract not owned by the vendor", async () => {
    findFirstMock.mockResolvedValue(null)

    const result = await getVendorContractCapitalSchedule("c-foreign")
    expect(result.hasSchedule).toBe(false)
    expect(result.capitalCost).toBe(0)
    expect(result.schedule).toEqual([])
  })
})
