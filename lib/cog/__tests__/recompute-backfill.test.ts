import { describe, it, expect, vi, beforeEach } from "vitest"
import { backfillCOGEnrichment } from "@/lib/actions/cog-import/backfill"

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: vi.fn() },
    cOGRecord: { count: vi.fn(), groupBy: vi.fn() },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))
const recomputeMock = vi.fn()
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: (...args: unknown[]) => recomputeMock(...args),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
const accrualMock = vi.fn()
vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: (...args: unknown[]) => accrualMock(...args),
  accrualRecomputeWarnings: (report: { failures: unknown[] }) => report.failures,
}))

import { prisma } from "@/lib/db"

beforeEach(() => {
  vi.clearAllMocks()
  accrualMock.mockResolvedValue({ failures: [] })
})

describe("backfillCOGEnrichment", () => {
  it("calls recomputeMatchStatusesForVendor once per distinct vendor on facility's active contracts", async () => {
    ;(prisma.contract.findMany as any).mockResolvedValue([
      { id: "c1", vendorId: "v1", additionalVendorIds: [] },
      { id: "c2", vendorId: "v1", additionalVendorIds: [] },
      { id: "c3", vendorId: "v2", additionalVendorIds: [] },
    ])
    ;(prisma.cOGRecord.count as any)
      .mockResolvedValueOnce(571)
      .mockResolvedValueOnce(420)
    ;(prisma.cOGRecord.groupBy as any).mockResolvedValue([
      { matchStatus: "on_contract", _count: 400 },
      { matchStatus: "off_contract_item", _count: 100 },
      { matchStatus: "out_of_scope", _count: 50 },
      { matchStatus: "pending", _count: 420 },
    ])
    recomputeMock.mockResolvedValue({ total: 30, updated: 4, changedContractIds: [] })

    const result = await backfillCOGEnrichment()

    expect(recomputeMock).toHaveBeenCalledTimes(2)
    expect(recomputeMock).toHaveBeenCalledWith("v1", "fac-1")
    expect(recomputeMock).toHaveBeenCalledWith("v2", "fac-1")
    expect(accrualMock).toHaveBeenCalledTimes(1)
    expect(accrualMock.mock.calls[0]).toEqual(["fac-1", ["v1", "v2"]])
    expect(result).toEqual({
      vendorsProcessed: 2,
      pendingBefore: 571,
      pendingAfter: 420,
      enriched: 151,
      recordsScanned: 60,
      recordsChanged: 8,
      onContract: 400,
      priceVariance: 0,
      offContract: 100,
      outOfScope: 50,
      unknownVendor: 0,
      pending: 420,
      recomputeFailures: [],
    })
  })

  it("returns zero counts when no active contracts exist", async () => {
    ;(prisma.contract.findMany as any).mockResolvedValue([])
    ;(prisma.cOGRecord.count as any).mockResolvedValue(0)
    ;(prisma.cOGRecord.groupBy as any).mockResolvedValue([])

    const result = await backfillCOGEnrichment()
    expect(result).toEqual({
      vendorsProcessed: 0,
      pendingBefore: 0,
      pendingAfter: 0,
      enriched: 0,
      recordsScanned: 0,
      recordsChanged: 0,
      onContract: 0,
      priceVariance: 0,
      offContract: 0,
      outOfScope: 0,
      unknownVendor: 0,
      pending: 0,
      recomputeFailures: [],
    })
    expect(recomputeMock).not.toHaveBeenCalled()
  })
})
