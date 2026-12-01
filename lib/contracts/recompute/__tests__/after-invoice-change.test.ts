import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  findMany: vi.fn(),
  recompute: vi.fn(),
}))

vi.mock("@/lib/db", () => ({ prisma: { contract: { findMany: h.findMany } } }))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: h.recompute,
}))

import { recomputeAccrualsAfterInvoiceChange } from "@/lib/contracts/recompute/after-invoice-change"

describe("recomputeAccrualsAfterInvoiceChange", () => {
  beforeEach(() => {
    h.findMany.mockReset()
    h.recompute.mockReset()
  })

  it("re-accrues every in-force payment_rebate contract covering the invoice vendors, primary or grouped", async () => {
    h.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }])
    h.recompute.mockResolvedValue({})
    await recomputeAccrualsAfterInvoiceChange("fac", ["v1", null, "v1", "v2"])
    const where = h.findMany.mock.calls[0]![0].where
    expect(where.facilityId).toBe("fac")
    expect(where.AND).toEqual([{ OR: [{ vendorId: { in: ["v1", "v2"] } }, { additionalVendorIds: { hasSome: ["v1", "v2"] } }] }])
    expect(where.terms).toEqual({ some: { termType: "payment_rebate", tiers: { some: {} } } })
    expect(h.recompute.mock.calls).toEqual([
      ["c1", "fac"],
      ["c2", "fac"],
    ])
  })

  it("does nothing without a vendor", async () => {
    await recomputeAccrualsAfterInvoiceChange("fac", [null, undefined])
    expect(h.findMany).not.toHaveBeenCalled()
  })

  it("a failing contract recompute does not stop the others or fail the import", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    h.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }])
    h.recompute.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({})
    await expect(recomputeAccrualsAfterInvoiceChange("fac", ["v1"])).resolves.toBeUndefined()
    expect(h.recompute).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledWith(
      "[recomputeAccrualsAfterInvoiceChange] accrual recompute failed",
      expect.any(Error),
      { facilityId: "fac", contractId: "c1" },
    )
    error.mockRestore()
  })
})
