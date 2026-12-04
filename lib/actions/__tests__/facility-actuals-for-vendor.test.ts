import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  facilityFindFirstMock,
  connectionFindFirstMock,
  cogFindManyMock,
  cogGroupByMock,
  cogAggregateMock,
  pendingFindFirstMock,
  pendingUpdateMock,
  benchmarkFindManyMock,
  caseFindManyMock,
  payorContractFindManyMock,
  vendorCogAggregateMock,
} = vi.hoisted(() => ({
  facilityFindFirstMock: vi.fn(),
  connectionFindFirstMock: vi.fn(),
  cogFindManyMock: vi.fn(),
  cogGroupByMock: vi.fn(),
  cogAggregateMock: vi.fn(),
  pendingFindFirstMock: vi.fn(),
  pendingUpdateMock: vi.fn(),
  benchmarkFindManyMock: vi.fn(),
  caseFindManyMock: vi.fn(),
  payorContractFindManyMock: vi.fn(),
  vendorCogAggregateMock: vi.fn(),
}))

const { requireVendorMock, requireCanMutateMock } = vi.hoisted(() => ({
  requireVendorMock: vi.fn(),
  requireCanMutateMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findFirst: facilityFindFirstMock },
    connection: { findFirst: connectionFindFirstMock },
    cOGRecord: {
      findMany: cogFindManyMock,
      groupBy: cogGroupByMock,
      aggregate: cogAggregateMock,
    },
    vendorCogRecord: { aggregate: vendorCogAggregateMock },
    vendorDivision: {
      findMany: vi.fn(async () => [{ categories: ["Spine"] }]),
    },
    pendingContract: {
      findFirst: pendingFindFirstMock,
      update: pendingUpdateMock,
    },
    productBenchmark: { findMany: benchmarkFindManyMock },
    case: { findMany: caseFindManyMock },
    payorContract: { findMany: payorContractFindManyMock },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: requireVendorMock,
}))

vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: requireCanMutateMock,
}))

const { divisionState } = vi.hoisted(() => ({
  divisionState: { divisionIds: undefined as string[] | undefined },
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => divisionState.divisionIds),
  divisionScopeWhere: vi.fn().mockResolvedValue({}),
  requireVendorDivisionScope: vi.fn(async () => ({
    ...(await requireVendorMock()),
    divisionIds: divisionState.divisionIds,
  })),
}))

import { matchesWhere } from "@/tests/helpers/match-where"
import {
  getFacilityActualsForVendor,
  getFacilityCurrentStateForVendor,
  getVendorProspectiveAnalysis,
} from "@/lib/actions/vendor-prospective"

beforeEach(() => {
  vi.clearAllMocks()
  divisionState.divisionIds = undefined
  requireVendorMock.mockResolvedValue({
    vendor: { id: "vendor-1" },
    user: { id: "user-1" },
  })
  requireCanMutateMock.mockResolvedValue(undefined)
})

describe("getFacilityActualsForVendor — two-way sync auto-pull (Wave-2 E)", () => {
  it("returns items + share + categorySpend over an accepted two_way connection", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      {
        vendorItemNo: "STK 123",
        extendedPrice: 1000,
        quantity: 10,
        category: "Joint replacement",
      },
      {
        vendorItemNo: "stk123",
        extendedPrice: 500,
        quantity: 5,
        category: "Joint Replacement",
      },
      {
        vendorItemNo: "OTHER-9",
        extendedPrice: 250,
        quantity: 0,
        category: "Trauma",
      },
    ])
    cogGroupByMock.mockResolvedValue([
      { category: "Joint Replacement", _sum: { extendedPrice: 5000 } },
      { category: "Trauma", _sum: { extendedPrice: 2000 } },
      { category: "Spine", _sum: { extendedPrice: 99999 } },
    ])

    const res = await getFacilityActualsForVendor("fac-1", [
      "STK123",
      "OTHER-9",
    ])

    expect(res.mode).toBe("two_way")
    if (res.mode !== "two_way") throw new Error("unreachable")
    expect(res.items).toEqual([
      { sku: "stk123", avgUnitPrice: 100, annualQty: 15 },
    ])
    expect(res.categorySpend).toBe(7000)
    expect(res.currentSharePct).toBe(25)
    expect(res.uncategorizedSpend).toBe(0)
  })

  it("gates on status:accepted AND mode:two_way for the caller's own vendor", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([])
    cogGroupByMock.mockResolvedValue([])

    await getFacilityActualsForVendor("fac-1", [])

    const where = connectionFindFirstMock.mock.calls[0][0].where as Record<
      string,
      unknown
    >
    expect(where).toEqual({
      facilityId: "fac-1",
      vendorId: "vendor-1",
      status: "accepted",
      mode: "two_way",
    })
  })

  it("returns the bare one_way shape (no COG reads) when no two-way connection exists", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue(null)

    const res = await getFacilityActualsForVendor("fac-1", ["STK123"])

    expect(res).toEqual({ mode: "one_way" })
    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(cogGroupByMock).not.toHaveBeenCalled()
  })

  it("throws for a facility without a vendor relationship (IDOR) before any connection read", async () => {
    facilityFindFirstMock.mockResolvedValue(null)

    await expect(
      getFacilityActualsForVendor("fac-foreign", ["STK123"]),
    ).rejects.toThrow(/not related to your organization/)

    expect(connectionFindFirstMock).not.toHaveBeenCalled()
    expect(cogFindManyMock).not.toHaveBeenCalled()
  })

  it("matches SKUs via normalizeSku — folds case/whitespace, preserves separators", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      {
        vendorItemNo: " AB - 12 ",
        extendedPrice: 300,
        quantity: 3,
        category: "Trauma",
      },
      {
        vendorItemNo: "AB1-2",
        extendedPrice: 900,
        quantity: 9,
        category: "Trauma",
      },
    ])
    cogGroupByMock.mockResolvedValue([
      { category: "Trauma", _sum: { extendedPrice: 2400 } },
    ])

    const res = await getFacilityActualsForVendor("fac-1", ["AB-12"])

    if (res.mode !== "two_way") throw new Error("expected two_way")
    expect(res.items).toEqual([
      { sku: "ab-12", avgUnitPrice: 100, annualQty: 3 },
    ])
    expect(res.currentSharePct).toBe(50)
  })
})

describe("getFacilityActualsForVendor — category spend never falls back to the facility total", () => {
  it("returns no category spend or share when every one of the vendor's rows has a blank category", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      { vendorItemNo: "A", extendedPrice: 1000, quantity: 2, category: null },
      { vendorItemNo: "B", extendedPrice: 500, quantity: 1, category: "  " },
    ])
    cogGroupByMock.mockResolvedValue([
      { category: "Spine", _sum: { extendedPrice: 9_000_000 } },
      { category: null, _sum: { extendedPrice: 14_000_000 } },
    ])

    const res = await getFacilityActualsForVendor("fac-1", ["A"])

    expect(res.mode).toBe("two_way")
    if (res.mode !== "two_way") return
    expect(res.categorySpend).toBeNull()
    expect(res.currentSharePct).toBeNull()
    expect(res.items).toEqual([{ sku: "a", avgUnitPrice: 500, annualQty: 2 }])
  })

  it("sums only the facility's spend in the vendor's own categories", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      { vendorItemNo: "A", extendedPrice: 1000, quantity: 2, category: "Spine" },
      { vendorItemNo: "B", extendedPrice: 500, quantity: 1, category: null },
    ])
    cogGroupByMock.mockResolvedValue([
      { category: "Spine", _sum: { extendedPrice: 6000 } },
      { category: "Trauma", _sum: { extendedPrice: 9_000_000 } },
      { category: null, _sum: { extendedPrice: 14_000_000 } },
    ])

    const res = await getFacilityActualsForVendor("fac-1", [])

    if (res.mode !== "two_way") throw new Error("expected two_way")
    expect(res.categorySpend).toBe(6000)
    expect(res.currentSharePct).toBe(16.7)
    expect(res.uncategorizedSpend).toBe(500)
  })

  it("keeps uncategorized vendor spend out of the share, so it can never pass 100%", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      { vendorItemNo: "A", extendedPrice: 1000, quantity: 2, category: "Spine" },
      { vendorItemNo: "B", extendedPrice: 50_000, quantity: 1, category: "" },
    ])
    cogGroupByMock.mockResolvedValue([
      { category: "Spine", _sum: { extendedPrice: 1000 } },
      { category: null, _sum: { extendedPrice: 50_000 } },
    ])

    const res = await getFacilityActualsForVendor("fac-1", [])

    if (res.mode !== "two_way") throw new Error("expected two_way")
    expect(res.currentSharePct).toBe(100)
    expect(res.uncategorizedSpend).toBe(50_000)
  })
})

describe("getFacilityCurrentStateForVendor — mode gate (Charles round-3)", () => {
  it("one-way: reads only the caller's own vendor COG, never facility data", async () => {
    facilityFindFirstMock.mockResolvedValue({
      id: "fac-1",
      name: "Lighthouse Surgical Center",
    })
    connectionFindFirstMock.mockResolvedValue(null)
    vendorCogAggregateMock.mockResolvedValue({
      _sum: { extendedPrice: 900 },
      _count: { _all: 3 },
    })

    const res = await getFacilityCurrentStateForVendor("fac-1")

    expect(res).toEqual({
      facilityId: "fac-1",
      facilityName: "Lighthouse Surgical Center",
      mode: "one_way",
      currentVendorSpend: 900,
      annualCaseVolume: 0,
      measuredReimbursement: 0,
      reimbursementCoverage: { withRate: 0, totalCases: 0 },
      hasData: true,
    })
    expect(cogFindManyMock).not.toHaveBeenCalled()
    expect(cogAggregateMock).not.toHaveBeenCalled()
    expect(caseFindManyMock).not.toHaveBeenCalled()
    expect(payorContractFindManyMock).not.toHaveBeenCalled()
  })

  it("one-way: the vendor COG read is the caller's own rows at that facility, in its divisions", async () => {
    divisionState.divisionIds = ["div-a"]
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1", name: "F" })
    connectionFindFirstMock.mockResolvedValue(null)
    vendorCogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: null }, _count: { _all: 0 } })

    const res = await getFacilityCurrentStateForVendor("fac-1")

    expect(res.currentVendorSpend).toBe(0)
    expect(res.hasData).toBe(false)
    const where = vendorCogAggregateMock.mock.calls[0][0].where
    const row = (over: Record<string, unknown>) => ({
      vendorId: "vendor-1",
      vendorDivisionId: "div-a",
      facilityId: "fac-1",
      transactionDate: new Date(Date.now() - 30 * 86_400_000),
      ...over,
    })
    expect(matchesWhere(row({}), where)).toBe(true)
    expect(matchesWhere(row({ vendorId: "vendor-2" }), where)).toBe(false)
    expect(matchesWhere(row({ vendorDivisionId: "div-b" }), where)).toBe(false)
    expect(matchesWhere(row({ facilityId: "fac-2" }), where)).toBe(false)
  })

  it("gates on the exact accepted+two_way where for the caller's own vendor", async () => {
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1", name: "F" })
    connectionFindFirstMock.mockResolvedValue(null)
    vendorCogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: null }, _count: { _all: 0 } })

    await getFacilityCurrentStateForVendor("fac-1")

    expect(connectionFindFirstMock.mock.calls[0][0].where).toEqual({
      facilityId: "fac-1",
      vendorId: "vendor-1",
      status: "accepted",
      mode: "two_way",
    })
  })

  it("two-way: spend is the facility's purchases from the caller vendor only, with the facility actuals", async () => {
    facilityFindFirstMock.mockResolvedValue({
      id: "fac-1",
      name: "Lighthouse Surgical Center",
    })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    cogFindManyMock.mockResolvedValue([
      { vendorItemNo: "A", extendedPrice: 1000, quantity: 1, category: "Spine" },
      { vendorItemNo: "B", extendedPrice: 500, quantity: 1, category: "Spine" },
    ])
    caseFindManyMock.mockResolvedValue([
      {
        totalReimbursement: 12_000,
        primaryCptCode: "27447",
        dateOfSurgery: new Date("2025-06-01"),
        procedures: [],
      },
      {
        totalReimbursement: 0,
        primaryCptCode: "27447",
        dateOfSurgery: new Date("2025-09-01"),
        procedures: [],
      },
    ])
    payorContractFindManyMock.mockResolvedValue([])

    const res = await getFacilityCurrentStateForVendor("fac-1")

    expect(res.mode).toBe("two_way")
    expect(res.currentVendorSpend).toBe(1500)
    expect(res.annualCaseVolume).toBe(2)
    expect(res.measuredReimbursement).toBe(12_000)
    expect(res.reimbursementCoverage).toEqual({ withRate: 1, totalCases: 2 })
    expect(res.hasData).toBe(true)
    expect(cogAggregateMock).not.toHaveBeenCalled()
    expect(cogGroupByMock).not.toHaveBeenCalled()
    expect(vendorCogAggregateMock).not.toHaveBeenCalled()
    const where = cogFindManyMock.mock.calls[0][0].where
    const row = (over: Record<string, unknown>) => ({
      facilityId: "fac-1",
      vendorId: "vendor-1",
      transactionDate: new Date(Date.now() - 30 * 86_400_000),
      ...over,
    })
    expect(matchesWhere(row({}), where)).toBe(true)
    expect(matchesWhere(row({ vendorId: "vendor-other" }), where)).toBe(false)
    expect(matchesWhere(row({ vendorId: null }), where)).toBe(false)
    expect(matchesWhere(row({ facilityId: "fac-2" }), where)).toBe(false)
  })

  it("two-way: a division-restricted caller counts only its divisions' categories, the same total the facility actuals card shows", async () => {
    divisionState.divisionIds = ["div-a"]
    facilityFindFirstMock.mockResolvedValue({ id: "fac-1", name: "F" })
    connectionFindFirstMock.mockResolvedValue({ id: "conn-1" })
    const rows = [
      { vendorItemNo: "A", extendedPrice: 1000, quantity: 2, category: "Spine" },
      { vendorItemNo: "B", extendedPrice: 700, quantity: 1, category: "Trauma" },
    ]
    cogFindManyMock.mockResolvedValue(rows)
    cogGroupByMock.mockResolvedValue([{ category: "Spine", _sum: { extendedPrice: 4000 } }])
    caseFindManyMock.mockResolvedValue([])
    payorContractFindManyMock.mockResolvedValue([])

    const state = await getFacilityCurrentStateForVendor("fac-1")
    const actuals = await getFacilityActualsForVendor("fac-1", ["A"])

    expect(state.currentVendorSpend).toBe(1000)
    expect(actuals.mode).toBe("two_way")
    if (actuals.mode !== "two_way") return
    expect(actuals.currentSharePct).toBe(25)
    expect(state.currentVendorSpend / (actuals.categorySpend ?? 0)).toBeCloseTo(0.25, 6)
  })

  it("throws for an unrelated facility (IDOR) before the connection read", async () => {
    facilityFindFirstMock.mockResolvedValue(null)

    await expect(
      getFacilityCurrentStateForVendor("fac-foreign"),
    ).rejects.toThrow(/not related to your organization/)
    expect(connectionFindFirstMock).not.toHaveBeenCalled()
  })
})

describe("runAnalysis persist block — dealAssumptions round-trip (Wave-2 D)", () => {
  it("persists every Step-1 assumption in UI units (whole percents) alongside the score", async () => {
    facilityFindFirstMock.mockResolvedValue({
      id: "fac-1",
      name: "Lighthouse Surgical Center",
      type: "asc",
    })
    pendingFindFirstMock.mockResolvedValue({
      id: "prop-1",
      pricingData: { kind: "vendor_proposal" },
    })
    benchmarkFindManyMock.mockResolvedValue([])
    pendingUpdateMock.mockResolvedValue({})

    await getVendorProspectiveAnalysis({
      facilityId: "fac-1",
      contractVariant: "CAPITAL_TIE_IN",
      pricingScenarios: [
        {
          scenarioName: "Target",
          unitPrice: 100,
          estimatedAnnualVolume: 100,
          rebatePercent: 2,
        },
      ],
      targetGrossMarginPercent: 0.4,
      minimumAcceptableGrossMarginPercent: 0.25,
      internalUnitCost: 55,
      facilityEstimatedAnnualSpend: 500_000,
      facilityCurrentVendorShare: 0.2,
      targetVendorShare: 0.5,
      capitalDetails: {
        equipmentCost: 200_000,
        annualMaintenanceCost: 5_000,
        termMonths: 60,
        interestRate: 0.05,
        discountRate: 0.1,
      },
      constructs: [],
      currentAnnualSpend: 1_000,
      proposalRowId: "prop-1",
    })

    expect(pendingUpdateMock).toHaveBeenCalledOnce()
    const data = pendingUpdateMock.mock.calls[0][0].data as {
      pricingData: Record<string, unknown>
    }
    expect(data.pricingData.dealAssumptions).toEqual({
      targetMarginPct: 40,
      floorMarginPct: 25,
      currentSharePct: 20,
      estimatedSpend: 500_000,
      estimatedSpendCategory: null,
      estimatedCategorySpends: null,
      internalUnitCost: 55,
      contractVariant: "CAPITAL_TIE_IN",
      capital: {
        equipmentCost: 200_000,
        annualMaintenanceCost: 5_000,
        termMonths: 60,
        interestRatePct: 5,
        discountRatePct: 10,
      },
    })
    expect(data.pricingData.dealFacilityId).toBe("fac-1")
    expect(data.pricingData.dealTargetSharePct).toBe(50)
  })
})
