import { describe, it, expect, vi, beforeEach } from "vitest"

const { findManyMock } = vi.hoisted(() => ({ findManyMock: vi.fn() }))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => undefined),
  divisionScopeWhere: vi.fn(async () => ({})),
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "ven-2" },
    divisionIds: ["div-a"],
  })),
}))
vi.mock("@/lib/db", () => ({
  prisma: { contract: { findMany: findManyMock } },
}))
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getVendorRecentContracts } from "@/lib/actions/vendor-dashboard"
import { contractsPrimaryOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"

beforeEach(() => {
  findManyMock.mockReset()
})

describe("getVendorRecentContracts — grouped secondaries", () => {
  it("flags rows the vendor does not primary-own as financialsRestricted", async () => {
    findManyMock
      .mockResolvedValueOnce([
        { id: "c-own", name: "Own", status: "active", facility: { name: "Lighthouse Surgical Center" } },
        { id: "c-grp", name: "Grouped", status: "active", facility: null },
      ])
      .mockResolvedValueOnce([{ id: "c-own" }])
    const rows = await getVendorRecentContracts()
    expect(findManyMock.mock.calls[1][0]).toEqual({
      where: {
        AND: [
          { id: { in: ["c-own", "c-grp"] } },
          contractsPrimaryOwnedByVendor("ven-2", ["div-a"]),
        ],
      },
      select: { id: true },
    })
    expect(rows).toEqual([
      {
        id: "c-own",
        name: "Own",
        status: "active",
        facilityName: "Lighthouse Surgical Center",
        financialsRestricted: false,
      },
      {
        id: "c-grp",
        name: "Grouped",
        status: "active",
        facilityName: "Multiple Facilities",
        financialsRestricted: true,
      },
    ])
  })

  it("skips the ownership lookup when there are no contracts", async () => {
    findManyMock.mockResolvedValueOnce([])
    expect(await getVendorRecentContracts()).toEqual([])
    expect(findManyMock).toHaveBeenCalledTimes(1)
  })
})
