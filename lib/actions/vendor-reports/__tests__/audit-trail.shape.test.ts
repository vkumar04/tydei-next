import { beforeEach, describe, expect, it, vi } from "vitest"

const { contractFindFirstMock, loadLatestFeedDateMock, tierProgressMock } = vi.hoisted(() => ({
  contractFindFirstMock: vi.fn(),
  loadLatestFeedDateMock: vi.fn(),
  tierProgressMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirst: contractFindFirstMock },
    pOLineItem: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "vendor-parent" },
    user: { id: "user-1" },
    divisionIds: ["vendor-div"],
  })),
}))

vi.mock("@/lib/reports/coverage", () => ({
  buildRebateCalcAudit: vi.fn(() => ({ contractId: "c-1" })),
}))

vi.mock("@/lib/contracts/open-period-projection", () => ({
  loadContractOpenPeriodProjection: vi.fn(async () => ({ projected: 0, headline: null, terms: [] })),
}))

vi.mock("@/lib/contracts/facility-feed-freshness", () => ({
  loadLatestFeedDate: loadLatestFeedDateMock,
}))

vi.mock("@/lib/contracts/open-period-tier-progress", () => ({
  openPeriodTierProgress: tierProgressMock,
}))

import { getVendorRebateCalculationAudit } from "../audit-trail"

const vendorOwnDate = new Date("2026-11-20T00:00:00Z")

beforeEach(() => {
  vi.clearAllMocks()
  contractFindFirstMock.mockResolvedValue({
    id: "c-1",
    facilityId: "fac-1",
    vendorId: "vendor-div",
    additionalVendorIds: ["vendor-other"],
    contractFacilities: [{ facilityId: "fac-2" }],
    terms: [],
    pricingItems: [],
  })
  loadLatestFeedDateMock.mockResolvedValue(vendorOwnDate)
  tierProgressMock.mockImplementation((_c, _p, _asOf, latestFeedDate: Date | null) => ({
    reachUnjudgeableReason: null,
    latestFeedDate: latestFeedDate ? latestFeedDate.toISOString() : null,
  }))
})

describe("getVendorRebateCalculationAudit", () => {
  it("is exported as an async function", () => {
    expect(getVendorRebateCalculationAudit).toBeTypeOf("function")
    expect(getVendorRebateCalculationAudit.constructor.name).toBe("AsyncFunction")
    expect(getVendorRebateCalculationAudit.length).toBe(1)
  })

  it("paces the open period on the contract vendor's own purchases, never the facility's whole feed", async () => {
    const audit = await getVendorRebateCalculationAudit("c-1")

    expect(loadLatestFeedDateMock).toHaveBeenCalledTimes(1)
    expect(loadLatestFeedDateMock).toHaveBeenCalledWith(["fac-1", "fac-2"], expect.any(Date), ["vendor-div"])
    expect(tierProgressMock).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.any(Date), vendorOwnDate)
    expect(audit.openPeriod?.latestFeedDate).toBe(vendorOwnDate.toISOString())
  })
})
