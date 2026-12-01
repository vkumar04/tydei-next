import { describe, it, expect, vi, beforeEach } from "vitest"

const { countMock } = vi.hoisted(() => ({ countMock: vi.fn() }))

vi.mock("@/lib/divisions/caller-divisions", async () => {
  const auth = await import("@/lib/actions/auth")
  return {
    callerVendorDivisionIds: vi.fn(async () => undefined),
    divisionScopeWhere: vi.fn(async () => ({})),
    requireVendorDivisionScope: vi.fn(async () => ({
      ...(await auth.requireVendor()),
      divisionIds: undefined,
    })),
  }
})
vi.mock("@/lib/db", () => ({
  prisma: { contract: { count: countMock } },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn().mockResolvedValue({ vendor: { id: "ven-1" } }),
}))
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }))

import { getVendorContractStatusBreakdown } from "@/lib/actions/vendor-dashboard"

beforeEach(() => {
  countMock.mockReset()
  countMock.mockResolvedValue(0)
})

describe("getVendorContractStatusBreakdown — effective lifecycle", () => {
  it("counts active from the effective status, not the stored column alone", async () => {
    await getVendorContractStatusBreakdown()
    const activeWhere = JSON.stringify(countMock.mock.calls[0][0].where)
    expect(activeWhere).toContain("ven-1")
    expect(activeWhere).toContain("expirationDate")
  })

  it("buckets stored-active contracts past their expiration date as expired", async () => {
    await getVendorContractStatusBreakdown()
    const expiredWhere = JSON.stringify(countMock.mock.calls[2][0].where)
    expect(expiredWhere).toContain("ven-1")
    expect(expiredWhere).toContain('"status":{"in":["active","expiring"]}')
    expect(expiredWhere).toContain("expirationDate")
  })
})
