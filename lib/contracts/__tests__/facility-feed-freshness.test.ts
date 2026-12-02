import { beforeEach, describe, expect, it, vi } from "vitest"

const { findFirstMock } = vi.hoisted(() => ({ findFirstMock: vi.fn() }))

vi.mock("@/lib/db", () => ({
  prisma: { cOGRecord: { findFirst: findFirstMock } },
}))

import {
  latestFeedDateFor,
  loadFacilityFeedDates,
  loadLatestFeedDate,
} from "@/lib/contracts/facility-feed-freshness"

const asOf = new Date("2026-12-02T00:00:00Z")

beforeEach(() => {
  findFirstMock.mockReset()
})

describe("loadFacilityFeedDates", () => {
  it("reads each facility's newest COG row on or before asOf through the indexed descending lookup", async () => {
    findFirstMock.mockImplementation(async ({ where }: { where: { facilityId: string } }) =>
      where.facilityId === "fac-a" ? { transactionDate: new Date("2026-11-28T00:00:00Z") } : null,
    )
    const feed = await loadFacilityFeedDates(["fac-a", "fac-b", "fac-a"], asOf)

    expect(findFirstMock).toHaveBeenCalledTimes(2)
    expect(findFirstMock).toHaveBeenCalledWith({
      where: { facilityId: "fac-a", transactionDate: { lte: asOf } },
      orderBy: { transactionDate: "desc" },
      select: { transactionDate: true },
    })
    expect(feed.get("fac-a")?.toISOString()).toBe("2026-11-28T00:00:00.000Z")
    expect(feed.has("fac-b")).toBe(false)
  })

  it("limits the lookup to the given vendors so a vendor never sees the facility's whole feed", async () => {
    findFirstMock.mockResolvedValue({ transactionDate: new Date("2026-11-20T00:00:00Z") })
    await loadLatestFeedDate(["fac-a"], asOf, ["vendor-1", "vendor-1"])

    expect(findFirstMock).toHaveBeenCalledWith({
      where: { facilityId: "fac-a", vendorId: { in: ["vendor-1"] }, transactionDate: { lte: asOf } },
      orderBy: { transactionDate: "desc" },
      select: { transactionDate: true },
    })
  })
})

describe("latestFeedDateFor", () => {
  it("takes the newest date across the contract's facilities and ignores the rest", () => {
    const feed = new Map([
      ["fac-a", new Date("2026-11-01T00:00:00Z")],
      ["fac-b", new Date("2026-11-15T00:00:00Z")],
      ["fac-c", new Date("2026-12-01T00:00:00Z")],
    ])
    expect(latestFeedDateFor(feed, ["fac-a", "fac-b"])?.toISOString()).toBe("2026-11-15T00:00:00.000Z")
    expect(latestFeedDateFor(feed, ["fac-x"])).toBeNull()
  })
})
