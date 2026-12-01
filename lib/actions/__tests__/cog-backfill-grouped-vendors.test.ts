import { describe, expect, it, vi } from "vitest"

const { recompute } = vi.hoisted(() => ({
  recompute: vi.fn(async (_vendorId: string, _facilityId: string) => ({
    updated: 0,
    changedContractIds: [] as string[],
  })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => [
        { id: "c-1", vendorId: "ven-primary", additionalVendorIds: ["ven-extra-a", "ven-extra-b"] },
        { id: "c-2", vendorId: "ven-extra-a", additionalVendorIds: [] },
      ]),
    },
    cOGRecord: { count: vi.fn(async () => 0), groupBy: vi.fn(async () => []) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: recompute }))

import { backfillCOGEnrichment } from "@/lib/actions/cog-import/backfill"

describe("backfillCOGEnrichment", () => {
  it("re-matches every vendor a grouped contract covers, once each", async () => {
    const result = await backfillCOGEnrichment()
    const vendors = recompute.mock.calls.map((c) => c[0]).sort()
    expect(vendors).toEqual(["ven-extra-a", "ven-extra-b", "ven-primary"])
    expect(recompute.mock.calls.every((c) => c[1] === "fac-1")).toBe(true)
    expect(result.vendorsProcessed).toBe(3)
  })
})
