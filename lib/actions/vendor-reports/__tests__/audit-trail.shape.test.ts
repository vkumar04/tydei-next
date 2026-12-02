import { beforeEach, describe, expect, it, vi } from "vitest"

const { contractFindFirstMock, loadFeedDatesMock, tierProgressMock } = vi.hoisted(() => ({
  contractFindFirstMock: vi.fn(),
  loadFeedDatesMock: vi.fn(),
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
  loadLatestFeedDate: loadFeedDatesMock,
  loadFacilityFeedDates: loadFeedDatesMock,
}))

vi.mock("@/lib/contracts/open-period-tier-progress", () => ({
  openPeriodTierProgress: tierProgressMock,
}))

import { getVendorRebateCalculationAudit } from "../audit-trail"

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
  loadFeedDatesMock.mockResolvedValue(new Date("2026-11-20T00:00:00Z"))
  tierProgressMock.mockImplementation((_c, _p, _asOf, latestFeedDate: Date | null) => ({
    reachUnjudgeableReason: latestFeedDate ? null : "data_stale",
    latestFeedDate: latestFeedDate ? latestFeedDate.toISOString() : null,
  }))
})

describe("getVendorRebateCalculationAudit", () => {
  it("is exported as an async function", () => {
    expect(getVendorRebateCalculationAudit).toBeTypeOf("function")
    expect(getVendorRebateCalculationAudit.constructor.name).toBe("AsyncFunction")
    expect(getVendorRebateCalculationAudit.length).toBe(1)
  })

  it("paces the open period on the wall clock and never reads or returns a facility feed date", async () => {
    const audit = await getVendorRebateCalculationAudit("c-1")

    expect(loadFeedDatesMock).not.toHaveBeenCalled()
    const [, , asOf, feedDate] = tierProgressMock.mock.calls[0]!
    expect(feedDate).toBe(asOf)
    expect(audit.openPeriod?.reachUnjudgeableReason).toBeNull()
    expect(audit.openPeriod?.latestFeedDate).toBeNull()
  })
})
