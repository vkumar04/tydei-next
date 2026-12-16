import { describe, expect, it, vi, beforeEach } from "vitest"

const tables: string[][][] = []
const findMany = vi.fn()

vi.mock("jspdf-autotable", () => ({
  default: vi.fn((_doc: unknown, opts: { body: string[][] }) => {
    tables.push(opts.body)
  }),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    facility: { findUniqueOrThrow: vi.fn(async () => ({ name: "Lighthouse" })) },
    rebate: { findMany: (...args: unknown[]) => findMany(...args) },
  },
}))

import { generateRebateReport } from "@/lib/pdf/rebate-report"

const row = (start: string, end: string, earned: number, collected: number) => ({
  payPeriodStart: new Date(start),
  payPeriodEnd: new Date(end),
  rebateEarned: earned,
  rebateCollected: collected,
  rebateUnearned: 0,
  collectionDate: collected > 0 ? new Date(end) : null,
  contract: { name: "Arthrex", vendor: { name: "Arthrex" } },
})

describe("rebate PDF uses the collected-on-earned basis (g-fb-rep-rebate-pdf-other)", () => {
  beforeEach(() => {
    tables.length = 0
    findMany.mockReset()
  })

  it("selects rebates whose pay period ended in the range and capped at today", async () => {
    findMany.mockResolvedValue([])
    const now = new Date("2026-12-04T12:00:00Z")
    await generateRebateReport("fac-1", { from: "2026-01-01", to: "2026-12-31" }, now)
    const where = findMany.mock.calls[0]![0].where
    expect(where.facilityId).toBe("fac-1")
    expect(where.payPeriodEnd.gte.toISOString()).toBe("2026-01-01T00:00:00.000Z")
    expect(where.payPeriodEnd.lte.toISOString()).toBe(now.toISOString())
    expect(where.payPeriodStart).toBeUndefined()
  })

  it("leaves out the rebates of draft and pending contracts", async () => {
    findMany.mockResolvedValue([])
    await generateRebateReport(
      "fac-1",
      { from: "2026-01-01", to: "2026-12-31" },
      new Date("2026-12-04T12:00:00Z"),
    )
    const where = findMany.mock.calls[0]![0].where
    expect(where.contract).toEqual({ status: { in: ["active", "expiring", "expired"] } })
  })

  it("earned, collected on earned and outstanding come from the same rows", async () => {
    findMany.mockResolvedValue([
      row("2026-01-01", "2026-03-31", 1_000, 1_000),
      row("2026-04-01", "2026-06-30", 2_000, 500),
      row("2026-07-01", "2026-09-30", 3_000, 0),
    ])
    await generateRebateReport(
      "fac-1",
      { from: "2026-01-01", to: "2026-12-31" },
      new Date("2026-12-04T12:00:00Z"),
    )
    const overview = tables[0]!
    expect(overview).toContainEqual(["Rebates Earned in Range", "$6,000"])
    expect(overview).toContainEqual(["Collected on Earned", "$1,500"])
    expect(overview).toContainEqual(["Outstanding", "$4,500"])
    expect(overview).toContainEqual(["Number of Rebate Records", "3"])
  })
})
