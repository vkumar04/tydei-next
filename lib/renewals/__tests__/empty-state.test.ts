import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renewalsEmptyDescription, renewalsEmptyTitle } from "@/lib/renewals/empty-state"

const findFirst = vi.fn()

vi.mock("@/lib/db", () => ({
  prisma: { contract: { findFirst: (...args: unknown[]) => findFirst(...args) } },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(),
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

import { getNextExpiringContract } from "@/lib/actions/renewals"

beforeEach(() => {
  findFirst.mockReset()
})

describe("renewals empty state (s1-renewals-list)", () => {
  it("names the next contract to expire and its date", () => {
    expect(renewalsEmptyTitle(365)).toBe("No upcoming renewals in the next 365 days")
    expect(
      renewalsEmptyDescription({
        name: "Arthrex Sports Medicine",
        vendorName: "Arthrex",
        expirationDate: "2027-12-31T12:00:00.000Z",
      }),
    ).toBe("The next contract to expire is Arthrex Sports Medicine (Arthrex) on Dec 31, 2027.")
  })

  it("shows a UTC-midnight expiration on its own calendar day", () => {
    expect(
      renewalsEmptyDescription({
        name: "Stryker Joint Replacement",
        vendorName: "Stryker",
        expirationDate: "2026-10-01T00:00:00.000Z",
      }),
    ).toBe("The next contract to expire is Stryker Joint Replacement (Stryker) on Oct 1, 2026.")
  })

  it("says so when no contract in force has an end date", () => {
    expect(renewalsEmptyDescription(null)).toBe("No contract in force has an expiration date.")
  })

  it("shows nothing while the next-expiring lookup has not answered", () => {
    expect(renewalsEmptyDescription(undefined)).toBe("")
  })

  it("refuses a window that is not a positive whole number of days up to ten years", async () => {
    for (const windowDays of [0, -1, 1.5, 3651, Number.NaN]) {
      await expect(getNextExpiringContract({ windowDays })).rejects.toThrow()
    }
    expect(findFirst).not.toHaveBeenCalled()
    findFirst.mockResolvedValue(null)
    await expect(getNextExpiringContract({ windowDays: 3650 })).resolves.toBeNull()
  })

  it("looks past the window among the caller's in-force contracts, soonest first", async () => {
    findFirst.mockResolvedValue({
      id: "c-1",
      name: "Arthrex Sports Medicine",
      expirationDate: new Date("2027-12-31T00:00:00Z"),
      vendor: { name: "Arthrex" },
    })
    const next = await getNextExpiringContract({ windowDays: 365 })
    expect(next).toEqual({
      id: "c-1",
      name: "Arthrex Sports Medicine",
      vendorName: "Arthrex",
      expirationDate: "2027-12-31T00:00:00.000Z",
    })
    const arg = findFirst.mock.calls[0]![0] as {
      where: { AND: Record<string, unknown>[] }
      orderBy: unknown
    }
    const json = JSON.stringify(arg.where)
    expect(json).toContain("fac-1")
    expect(arg.where.AND[2]).toHaveProperty("expirationDate.gt")
    expect(arg.orderBy).toEqual([{ expirationDate: "asc" }, { id: "asc" }])
  })

  it("returns null when nothing is left to expire", async () => {
    findFirst.mockResolvedValue(null)
    expect(await getNextExpiringContract({ windowDays: 365 })).toBeNull()
  })

  it("the renewals page uses the helpers for its empty state", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/renewals/renewals-client.tsx"),
      "utf8",
    )
    expect(src).toContain("renewalsEmptyDescription(nextExpiring)")
  })
})
