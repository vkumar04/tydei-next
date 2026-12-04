import { describe, it, expect, vi, beforeEach } from "vitest"

const rebateFindMany = vi.fn()
const termFindMany = vi.fn(async () => [{ id: "termspend1", termType: "spend_rebate" }])

vi.mock("@/lib/db", () => ({
  prisma: {
    rebate: { findMany: (args: unknown) => rebateFindMany(args) },
    contractTerm: { findMany: () => termFindMany() },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1", name: "Lighthouse Surgical Center" },
    user: { id: "u-1" },
  })),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getRebateBreakdownByType } from "@/lib/actions/reports/by-rebate-type"
import { queryKeys } from "@/lib/query-keys"

beforeEach(() => {
  rebateFindMany.mockReset()
})

describe("getRebateBreakdownByType — range-aware", () => {
  it("reads only rebates earned in the range and buckets them on the Reports basis", async () => {
    rebateFindMany.mockResolvedValue([
      {
        contractId: "c-1",
        payPeriodEnd: new Date("2026-09-30T00:00:00Z"),
        rebateEarned: 1_000,
        rebateCollected: 250,
        collectionDate: new Date("2026-10-15T00:00:00Z"),
        notes: "[auto-accrual] term:termspend1",
      },
    ])
    const rows = await getRebateBreakdownByType({
      vendorId: "v-1",
      dateFrom: "2026-09-01",
      dateTo: "2026-12-04",
    })
    const args = rebateFindMany.mock.calls[0][0] as {
      where: { payPeriodEnd: { gte: Date; lte: Date }; contract: { AND: unknown[] } }
    }
    expect(args.where.payPeriodEnd.gte.toISOString()).toBe("2026-09-01T00:00:00.000Z")
    expect(args.where.payPeriodEnd.lte.getTime()).toBeLessThanOrEqual(
      new Date("2026-12-04T00:00:00Z").getTime(),
    )
    expect(args.where.contract.AND).toContainEqual({ vendorId: "v-1" })
    expect(rows).toEqual([
      {
        termType: "spend_rebate",
        earned: 1_000,
        collected: 250,
        outstanding: 750,
        rowCount: 1,
        contractCount: 1,
        inferred: false,
      },
    ])
  })

  it("keys the query by vendor and range so a range change refetches", () => {
    const a = queryKeys.reports.byRebateType("all", { from: "2026-09-01", to: "2026-12-04" })
    const b = queryKeys.reports.byRebateType("all", { from: "2026-01-01", to: "2026-12-04" })
    expect(a).not.toEqual(b)
    expect(a.slice(0, 2)).toEqual(["reports", "by-rebate-type"])
  })
})
