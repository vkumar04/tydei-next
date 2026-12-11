import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  cogFindManyMock,
  contractFindManyMock,
  rebateFindManyMock,
  benchmarkFindManyMock,
  connectionFindManyMock,
} = vi.hoisted(() => ({
  cogFindManyMock: vi.fn(),
  contractFindManyMock: vi.fn(),
  rebateFindManyMock: vi.fn(),
  benchmarkFindManyMock: vi.fn(),
  connectionFindManyMock: vi.fn(),
}))

const { requireVendorMock } = vi.hoisted(() => ({
  requireVendorMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: { findMany: cogFindManyMock },
    contract: { findMany: contractFindManyMock },
    rebate: { findMany: rebateFindManyMock },
    productBenchmark: { findMany: benchmarkFindManyMock },
    connection: { findMany: connectionFindManyMock },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: requireVendorMock,
}))

const { callerDivisionIdsMock, divisionKeySetMock } = vi.hoisted(() => ({
  callerDivisionIdsMock: vi.fn(),
  divisionKeySetMock: vi.fn(),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: callerDivisionIdsMock,
}))

vi.mock("@/lib/divisions/category-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/divisions/category-scope")>()),
  divisionCategoryKeySet: divisionKeySetMock,
}))

import { getVendorOpportunityData } from "@/lib/actions/vendor-opportunity-data"

const OWN_ROWS = [
  {
    extendedPrice: 1000,
    quantity: 10,
    category: "Joint Replacement",
    facilityId: "fac-1",
  },
  {
    extendedPrice: 500,
    quantity: 5,
    category: "Joint Replacement",
    facilityId: "fac-1",
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  callerDivisionIdsMock.mockResolvedValue(undefined)
  divisionKeySetMock.mockResolvedValue(null)
  requireVendorMock.mockResolvedValue({
    vendor: { id: "vendor-1" },
    user: { id: "user-1" },
  })
  contractFindManyMock.mockResolvedValue([])
  rebateFindManyMock.mockResolvedValue([])
  benchmarkFindManyMock.mockResolvedValue([])
})

describe("getVendorOpportunityData — two-way mode gate on the market/competitor block", () => {
  it("one-way only: keeps the vendor's OWN rows but never runs the all-vendor market query", async () => {
    cogFindManyMock.mockResolvedValue(OWN_ROWS)
    connectionFindManyMock.mockResolvedValue([])

    const res = await getVendorOpportunityData()

    expect(res.currentRevenue).toBe(1500)
    expect(res.currentAsp).toBe(100)
    expect(res.hasData).toBe(true)

    expect(res.competitiveThreat).toBeNull()
    expect(res.topCompetitorSharePct).toBeNull()
    expect(res.addressableSpend).toBe(0)
    expect(res.currentShare).toBe(0)

    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
    expect(cogFindManyMock.mock.calls[0][0].where.vendorId).toBe("vendor-1")
  })

  it("gates the connection lookup on accepted+two_way for the caller's own vendor and facilities", async () => {
    cogFindManyMock.mockResolvedValue(OWN_ROWS)
    connectionFindManyMock.mockResolvedValue([])

    await getVendorOpportunityData()

    expect(connectionFindManyMock.mock.calls[0][0].where).toEqual({
      vendorId: "vendor-1",
      status: "accepted",
      mode: "two_way",
      facilityId: { in: ["fac-1"] },
    })
  })

  it("two-way path unchanged: market query runs on the two-way facilities only and reports the top competitor's share without its name", async () => {
    cogFindManyMock
      .mockResolvedValueOnce(OWN_ROWS)
      .mockResolvedValueOnce([
        {
          extendedPrice: 1500,
          category: "Joint Replacement",
          vendorId: "vendor-1",
          vendor: { name: "Us", displayName: null },
        },
        {
          extendedPrice: 4500,
          category: "Joint replacement",
          vendorId: "vendor-2",
          vendor: { name: "Smith & Nephew", displayName: null },
        },
        {
          extendedPrice: 99_999,
          category: "Spine",
          vendorId: "vendor-3",
          vendor: { name: "Other", displayName: null },
        },
      ])
    connectionFindManyMock.mockResolvedValue([{ facilityId: "fac-1" }])

    const res = await getVendorOpportunityData()

    const marketWhere = cogFindManyMock.mock.calls[1][0].where
    expect(marketWhere.facilityId).toEqual({ in: ["fac-1"] })
    expect(marketWhere.vendorId).toBeUndefined()

    expect(res.addressableSpend).toBe(6000)
    expect(res.currentShare).toBe(0.25)
    expect(res.competitiveThreat).toBe("Top competitor")
    expect(JSON.stringify(res)).not.toContain("Smith & Nephew")
    expect(cogFindManyMock.mock.calls[1][0].select).not.toHaveProperty("vendor")
    expect(res.topCompetitorSharePct).toBe(0.75)
  })

  it("returns null competitor fields (not 0 / a placeholder) when two-way market rows name no competitor", async () => {
    cogFindManyMock
      .mockResolvedValueOnce(OWN_ROWS)
      .mockResolvedValueOnce([
        {
          extendedPrice: 1500,
          category: "Joint Replacement",
          vendorId: "vendor-1",
          vendor: { name: "Us", displayName: null },
        },
      ])
    connectionFindManyMock.mockResolvedValue([{ facilityId: "fac-1" }])

    const res = await getVendorOpportunityData()

    expect(res.competitiveThreat).toBeNull()
    expect(res.topCompetitorSharePct).toBeNull()
    expect(res.addressableSpend).toBe(1500)
  })

  it("skips even the connection lookup when the vendor has no sales (nothing to gate)", async () => {
    cogFindManyMock.mockResolvedValue([])

    const res = await getVendorOpportunityData()

    expect(res.hasData).toBe(false)
    expect(res.competitiveThreat).toBeNull()
    expect(res.topCompetitorSharePct).toBeNull()
    expect(connectionFindManyMock).not.toHaveBeenCalled()
    expect(cogFindManyMock).toHaveBeenCalledTimes(1)
  })
})

describe("getVendorOpportunityData — hasData follows the caller's division scope", () => {
  it("a restricted caller whose division categories match none of the rows has no data", async () => {
    callerDivisionIdsMock.mockResolvedValue(["div-spine"])
    divisionKeySetMock.mockResolvedValue(new Set(["spine"]))
    cogFindManyMock.mockResolvedValue(OWN_ROWS)
    connectionFindManyMock.mockResolvedValue([])

    const res = await getVendorOpportunityData()

    expect(res.currentRevenue).toBe(0)
    expect(res.hasData).toBe(false)
  })

  it("a restricted caller whose divisions have no categories has no data", async () => {
    callerDivisionIdsMock.mockResolvedValue(["div-empty"])
    divisionKeySetMock.mockResolvedValue(new Set())
    cogFindManyMock.mockResolvedValue(OWN_ROWS)
    connectionFindManyMock.mockResolvedValue([])

    const res = await getVendorOpportunityData()

    expect(res.hasData).toBe(false)
  })

  it("a restricted caller with matching categories keeps its rows", async () => {
    callerDivisionIdsMock.mockResolvedValue(["div-recon"])
    divisionKeySetMock.mockResolvedValue(new Set(["joint replacement"]))
    cogFindManyMock.mockResolvedValue(OWN_ROWS)
    connectionFindManyMock.mockResolvedValue([])

    const res = await getVendorOpportunityData()

    expect(res.currentRevenue).toBe(1500)
    expect(res.hasData).toBe(true)
  })
})
