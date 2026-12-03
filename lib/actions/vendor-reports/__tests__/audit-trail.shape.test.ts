import { beforeEach, describe, expect, it, vi } from "vitest"

const {
  contractFindFirstMock,
  cogFindManyMock,
  rebateFindManyMock,
  poLineFindManyMock,
  loadFeedDatesMock,
  tierProgressMock,
} = vi.hoisted(() => ({
  contractFindFirstMock: vi.fn(),
  cogFindManyMock: vi.fn(async (): Promise<unknown[]> => []),
  rebateFindManyMock: vi.fn(async (): Promise<unknown[]> => []),
  poLineFindManyMock: vi.fn(async () => []),
  loadFeedDatesMock: vi.fn(),
  tierProgressMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findFirst: contractFindFirstMock },
    cOGRecord: { findMany: cogFindManyMock },
    rebate: { findMany: rebateFindManyMock },
    pOLineItem: { findMany: poLineFindManyMock },
    contractPricing: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "vendor-parent" },
    user: { id: "user-1" },
    divisionIds: ["vendor-div"],
  })),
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
  openPeriodLadderTerm: vi.fn(() => null),
}))

import { getVendorRebateCalculationAudit } from "../audit-trail"
import { matchesWhere } from "@/tests/helpers/match-where"

const rebate = (over: Record<string, unknown>) => ({
  id: "r-1",
  payPeriodStart: new Date("2025-07-05T00:00:00Z"),
  payPeriodEnd: new Date("2026-07-05T00:00:00Z"),
  rebateEarned: 578_860.67,
  rebateCollected: 578_860.67,
  collectionDate: new Date("2026-07-10T00:00:00Z"),
  notes: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  contractFindFirstMock.mockResolvedValue({
    id: "c-1",
    name: "Flex",
    contractType: "tie_in",
    facilityId: "fac-1",
    vendorId: "vendor-div",
    vendorDivisionId: "vendor-div",
    additionalVendorIds: ["vendor-other"],
    contractFacilities: [{ facilityId: "fac-2" }],
    effectiveDate: new Date("2025-01-05T00:00:00Z"),
    expirationDate: new Date("2028-01-05T00:00:00Z"),
    vendor: { id: "vendor-div", name: "Stryker" },
    terms: [],
  })
  loadFeedDatesMock.mockResolvedValue(new Date("2026-11-20T00:00:00Z"))
  tierProgressMock.mockImplementation((_c, _p, _asOf, latestFeedDate: Date | null) => ({
    reachUnjudgeableReason: latestFeedDate ? null : "data_stale",
    latestFeedDate: latestFeedDate ? latestFeedDate.toISOString() : null,
    periodStart: "2026-07-05",
    periodEnd: "2027-07-04",
    tierSpend: 1000,
    currentTier: 0,
    currentPayable: 0,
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

  it("reports earned, collected and outstanding from the contract's Rebate rows, not purchase orders", async () => {
    rebateFindManyMock.mockResolvedValueOnce([
      rebate({}),
      rebate({
        id: "r-open",
        payPeriodStart: new Date("2026-07-05T00:00:00Z"),
        payPeriodEnd: new Date("2099-01-01T00:00:00Z"),
        rebateEarned: 5000,
        rebateCollected: 0,
        collectionDate: null,
      }),
    ])
    const audit = await getVendorRebateCalculationAudit("c-1")
    expect(poLineFindManyMock).not.toHaveBeenCalled()
    expect(audit.ledger.earnedToDate).toBeCloseTo(578_860.67, 2)
    expect(audit.ledger.collectedToDate).toBeCloseTo(578_860.67, 2)
    expect(audit.ledger.outstanding).toBeCloseTo(0, 2)
    expect(audit.ledger.rows).toHaveLength(2)
  })

  it("reads Rebate rows only for this contract inside the caller's primary, division scope", async () => {
    await getVendorRebateCalculationAudit("c-1")
    const where = (rebateFindManyMock.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where
    const own = { id: "c-1", vendorId: "vendor-parent", vendorDivisionId: "vendor-div" }
    expect(matchesWhere({ contractId: "c-1", contract: own }, where)).toBe(true)
    expect(matchesWhere({ contractId: "c-2", contract: { ...own, id: "c-2" } }, where)).toBe(false)
    expect(
      matchesWhere({ contractId: "c-1", contract: { ...own, vendorDivisionId: "other-div" } }, where),
    ).toBe(false)
    expect(
      matchesWhere({ contractId: "c-1", contract: { ...own, vendorId: "vendor-other" } }, where),
    ).toBe(false)
  })

  it("lists only COG lines matched to this contract at its participating facilities", async () => {
    await getVendorRebateCalculationAudit("c-1")
    const where = (cogFindManyMock.mock.calls[0] as unknown as [{ where: Record<string, unknown> }])[0].where
    const line = (over: Record<string, unknown>) => ({
      contractId: "c-1",
      facilityId: "fac-1",
      vendorId: "vendor-parent",
      transactionDate: new Date("2026-08-01T00:00:00Z"),
      ...over,
    })
    expect(matchesWhere(line({}), where)).toBe(true)
    expect(matchesWhere(line({ facilityId: "fac-2", vendorId: "vendor-other" }), where)).toBe(true)
    expect(matchesWhere(line({ contractId: null }), where)).toBe(false)
    expect(matchesWhere(line({ contractId: "c-9" }), where)).toBe(false)
    expect(matchesWhere(line({ facilityId: "fac-9" }), where)).toBe(false)
    expect(matchesWhere(line({ transactionDate: new Date("2026-01-01T00:00:00Z") }), where)).toBe(false)
  })

  it("throws when the contract is not primary-owned in the caller's divisions", async () => {
    contractFindFirstMock.mockResolvedValueOnce(null)
    await expect(getVendorRebateCalculationAudit("c-1")).rejects.toThrow("Contract not found")
    expect(rebateFindManyMock).not.toHaveBeenCalled()
  })
})
