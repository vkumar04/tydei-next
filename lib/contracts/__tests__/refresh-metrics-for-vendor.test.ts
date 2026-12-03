import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  contractFindMany: vi.fn(),
  refreshContractMetrics: vi.fn(),
  shortfall: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: { contract: { findMany: h.contractFindMany } },
}))
vi.mock("@/lib/contracts/refresh-contract-metrics", () => ({
  refreshContractMetricsWithFacility: h.refreshContractMetrics,
}))
vi.mock("@/lib/contracts/recompute/tie-in-shortfall-engine", () => ({
  recomputeTieInShortfallLedgerWithFacility: h.shortfall,
}))

import {
  recomputeShortfallLedgersForContracts,
  refreshContractMetricsForVendor,
} from "@/lib/contracts/refresh-metrics-for-vendor"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  h.contractFindMany.mockResolvedValue([
    { id: "c-changed", contractType: "usage" },
    { id: "c-same", contractType: "usage" },
    { id: "c-broken", contractType: "tie_in" },
  ])
  h.refreshContractMetrics.mockImplementation(async (id: string) => {
    if (id === "c-broken") throw new Error("lock timeout")
    return { contractId: id, changed: id === "c-changed" }
  })
  h.shortfall.mockResolvedValue(undefined)
})

describe("refreshContractMetricsForVendor", () => {
  it("returns the contracts whose persisted metrics changed and the per-contract failures", async () => {
    const result = await refreshContractMetricsForVendor({
      vendorId: "v-1",
      facilityId: "f-1",
      shortfallLedger: false,
    })
    expect(result.changedContractIds).toEqual(["c-changed"])
    expect(result.failures).toEqual([
      { step: "refresh-metrics", reason: "Failed. Details are in the server log.", contractId: "c-broken" },
    ])
    expect(result).toMatchObject({ refreshed: 2, changed: 1, errored: 1 })
  })

  it("selects every contract the facility owns or participates in", async () => {
    await refreshContractMetricsForVendor({ vendorId: "v-1", facilityId: "f-2", shortfallLedger: false })
    const where = h.contractFindMany.mock.calls[0][0].where
    expect(where.AND).toContainEqual({
      OR: [{ facilityId: "f-2" }, { contractFacilities: { some: { facilityId: "f-2" } } }],
    })
  })

  it("includes shortfall-ledger failures when it rebuilds the ledger", async () => {
    h.shortfall.mockRejectedValueOnce(new Error("ledger down"))
    const result = await refreshContractMetricsForVendor({ vendorId: "v-1", facilityId: "f-1" })
    expect(result.failures).toContainEqual({
      step: "shortfall-ledger",
      reason: "Failed. Details are in the server log.",
      contractId: "c-broken",
    })
  })

  it("refreshes each contract under the iterated facility, not the session's", async () => {
    await refreshContractMetricsForVendor({ vendorId: "v-1", facilityId: "f-b", shortfallLedger: false })
    expect(h.refreshContractMetrics).toHaveBeenCalledWith("c-changed", "f-b")
    expect(h.refreshContractMetrics).toHaveBeenCalledWith("c-same", "f-b")
  })

  it("skips contracts another facility in the same fan-out already refreshed", async () => {
    const seen = new Set<string>()
    await refreshContractMetricsForVendor({
      vendorId: "v-1",
      facilityId: "f-a",
      shortfallLedger: false,
      skipContractIds: seen,
    })
    h.refreshContractMetrics.mockClear()
    const second = await refreshContractMetricsForVendor({
      vendorId: "v-1",
      facilityId: "f-b",
      shortfallLedger: false,
      skipContractIds: seen,
    })
    expect(h.refreshContractMetrics).not.toHaveBeenCalled()
    expect(second.refreshed).toBe(0)
  })
})

describe("recomputeShortfallLedgersForContracts", () => {
  it("returns failures instead of swallowing them", async () => {
    h.shortfall.mockRejectedValueOnce(new Error("boom"))
    const failures = await recomputeShortfallLedgersForContracts(
      [
        { id: "c-tie", contractType: "tie_in" },
        { id: "c-usage", contractType: "usage" },
      ],
      "f-1",
    )
    expect(failures).toEqual([{ step: "shortfall-ledger", reason: "Failed. Details are in the server log.", contractId: "c-tie" }])
  })
})
