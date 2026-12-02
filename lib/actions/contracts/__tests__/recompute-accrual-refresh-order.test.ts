import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  calls: [] as string[],
  refresh: vi.fn(),
  recompute: vi.fn(),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUnique: vi.fn(async () => ({ facilityId: "fac-1", contractFacilities: [] })),
    },
  },
}))

vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(async () => {}),
  invalidateFacilitiesAnalytics: vi.fn(async () => {}),
}))

vi.mock("@/lib/contracts/refresh-contract-metrics", () => ({
  refreshContractMetricsWithFacility: h.refresh,
}))

vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: h.recompute,
}))

import { recomputeAccrualForContract } from "@/lib/actions/contracts/recompute-accrual"

const RESULT = {
  inserted: 1,
  sumEarned: 10,
  volumeTermsMissingCpt: [],
  carveOutTermsMissingPricing: [],
}

beforeEach(() => {
  h.calls = []
  h.refresh.mockReset().mockImplementation(async () => {
    h.calls.push("refresh")
  })
  h.recompute.mockReset().mockImplementation(async () => {
    h.calls.push("recompute")
    return RESULT
  })
})

describe("recomputeAccrualForContract", () => {
  it("refreshes the stored metrics before running the engine", async () => {
    const result = await recomputeAccrualForContract("c-1")
    expect(h.calls).toEqual(["refresh", "recompute"])
    expect(h.refresh).toHaveBeenCalledWith("c-1", "fac-1")
    expect(h.recompute).toHaveBeenCalledWith("c-1", "fac-1")
    expect(result).toBe(RESULT)
  })

  it("still recomputes when the metrics refresh fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    h.refresh.mockImplementation(async () => {
      h.calls.push("refresh")
      throw new Error("boom")
    })
    await recomputeAccrualForContract("c-1")
    expect(h.calls).toEqual(["refresh", "recompute"])
    expect(error).toHaveBeenCalledWith(
      "[recomputeAccrualForContract] metrics refresh failed",
      expect.any(Error),
      { facilityId: "fac-1", contractId: "c-1" },
    )
    error.mockRestore()
  })
})
