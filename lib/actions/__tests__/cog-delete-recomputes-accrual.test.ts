import { beforeEach, describe, expect, it, vi } from "vitest"

const recomputeAccrual = vi.fn(async (_contractId: string, _facilityId: string) => ({}))
const refreshMetrics = vi.fn(async (_input: { vendorId: string; facilityId: string }) => ({
  refreshed: 0,
  changed: 0,
  errored: 0,
  changedContractIds: [] as string[],
  failures: [] as { step: string; reason: string; contractId: string }[],
}))
const shortfallLedgers = vi.fn(
  async (_contracts: { id: string; contractType: string }[], _facilityId: string) =>
    [] as { step: string; reason: string; contractId: string }[],
)
const contractFindMany = vi.fn(async (_args: unknown) => [
  { id: "contract-art", contractType: "tie_in" },
])
const cogDelete = vi.fn(async (_args: unknown) => ({ id: "cog-1", vendorId: "v-art" }))
const cogDeleteMany = vi.fn(async (_args: unknown) => ({ count: 2 }))
const cogFindMany = vi.fn(async (_args: unknown) => [{ vendorId: "v-art" }, { vendorId: "v-mdt" }])

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: { findMany: (a: unknown) => contractFindMany(a) },
    cOGRecord: {
      delete: (a: unknown) => cogDelete(a),
      deleteMany: (a: unknown) => cogDeleteMany(a),
      findMany: (a: unknown) => cogFindMany(a),
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: async () => {} }))
vi.mock("@/lib/actions/analytics/_cache", () => ({ invalidateFacilityAnalytics: async () => {} }))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: (c: string, f: string) => recomputeAccrual(c, f),
}))
vi.mock("@/lib/contracts/refresh-metrics-for-vendor", () => ({
  refreshContractMetricsForVendor: (i: { vendorId: string; facilityId: string; shortfallLedger?: boolean }) =>
    refreshMetrics(i),
  recomputeShortfallLedgersForContracts: (
    c: { id: string; contractType: string }[],
    f: string,
  ) => shortfallLedgers(c, f),
}))

import { bulkDeleteCOGRecords, deleteCOGRecord } from "@/lib/actions/cog-records"

describe("COG deletes re-run the accrual ledger", () => {
  beforeEach(() => {
    recomputeAccrual.mockClear()
    refreshMetrics.mockClear()
    contractFindMany.mockClear()
    shortfallLedgers.mockClear()
  })

  it("deleteCOGRecord recomputes accruals for the deleted row's vendor contracts", async () => {
    await deleteCOGRecord("cog-1")
    expect(contractFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            {
              OR: [
                { facilityId: "fac-1" },
                { contractFacilities: { some: { facilityId: "fac-1" } } },
              ],
            },
            {
              OR: [{ vendorId: { in: ["v-art"] } }, { additionalVendorIds: { hasSome: ["v-art"] } }],
            },
          ],
        }),
      }),
    )
    expect(recomputeAccrual).toHaveBeenCalledWith("contract-art", "fac-1")
  })

  it("bulkDeleteCOGRecords collects vendors before deleting and recomputes", async () => {
    await bulkDeleteCOGRecords(["cog-1", "cog-2"])
    expect(cogFindMany.mock.invocationCallOrder[0]).toBeLessThan(
      cogDeleteMany.mock.invocationCallOrder[0],
    )
    expect(refreshMetrics).toHaveBeenCalledTimes(2)
    expect(recomputeAccrual).toHaveBeenCalledWith("contract-art", "fac-1")
  })

  it("rebuilds the tie-in shortfall ledger after the accrual, not before", async () => {
    await deleteCOGRecord("cog-1")
    expect(refreshMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ shortfallLedger: false }),
    )
    expect(shortfallLedgers).toHaveBeenCalledWith(
      [{ id: "contract-art", contractType: "tie_in" }],
      "fac-1",
    )
    expect(recomputeAccrual.mock.invocationCallOrder[0]).toBeLessThan(
      shortfallLedgers.mock.invocationCallOrder[0]!,
    )
  })
})
