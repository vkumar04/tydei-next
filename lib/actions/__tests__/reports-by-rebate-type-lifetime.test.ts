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

describe("getRebateBreakdownByType — lifetime, range ignored (s4-rep-by-rebate-type)", () => {
  it("reads every rebate of the facility's contracts with no date filter: earned, collected and entries count the same rows", async () => {
    rebateFindMany.mockResolvedValue([
      {
        contractId: "c-1",
        payPeriodEnd: new Date("2024-12-31T00:00:00Z"),
        rebateEarned: 5_000,
        rebateCollected: 5_000,
        collectionDate: new Date("2025-02-01T00:00:00Z"),
        notes: "[auto-accrual] term:termspend1",
      },
      {
        contractId: "c-1",
        payPeriodEnd: new Date("2026-09-30T00:00:00Z"),
        rebateEarned: 1_000,
        rebateCollected: 250,
        collectionDate: new Date("2026-10-15T00:00:00Z"),
        notes: "[auto-accrual] term:termspend1",
      },
      {
        contractId: "c-1",
        payPeriodEnd: new Date("2099-12-31T00:00:00Z"),
        rebateEarned: 7_000,
        rebateCollected: 100,
        collectionDate: new Date("2026-10-16T00:00:00Z"),
        notes: "[auto-accrual] term:termspend1",
      },
    ])
    const rows = await getRebateBreakdownByType({ vendorId: "v-1" })
    const args = rebateFindMany.mock.calls[0][0] as {
      where: { payPeriodEnd?: unknown; contract: { AND: unknown[] } }
    }
    expect(args.where.payPeriodEnd).toBeUndefined()
    expect(args.where.contract.AND).toContainEqual({ vendorId: "v-1" })
    expect(rows).toEqual([
      {
        termType: "spend_rebate",
        earned: 13_000,
        collected: 5_350,
        rowCount: 3,
        contractCount: 1,
        inferred: false,
      },
    ])
  })

  it("never shows more collected than earned for a type when an open-period row has a collection logged", async () => {
    rebateFindMany.mockResolvedValue([
      {
        contractId: "c-1",
        payPeriodEnd: new Date("2099-03-31T00:00:00Z"),
        rebateEarned: 2_000,
        rebateCollected: 2_000,
        collectionDate: new Date("2026-11-30T00:00:00Z"),
        notes: "[auto-accrual] term:termspend1",
      },
    ])
    const [row] = await getRebateBreakdownByType()
    expect(row.earned).toBe(2_000)
    expect(row.collected).toBe(2_000)
    expect(row.collected).toBeLessThanOrEqual(row.earned)
    expect(row.rowCount).toBe(1)
  })

  it("scopes to contracts the facility owns or participates in, and drops draft and pending contracts", async () => {
    rebateFindMany.mockResolvedValue([])
    await getRebateBreakdownByType()
    const args = rebateFindMany.mock.calls[0][0] as { where: { contract: unknown } }
    expect(args.where.contract).toEqual({
      AND: [
        { OR: [{ facilityId: "fac-1" }, { contractFacilities: { some: { facilityId: "fac-1" } } }] },
        { status: { in: ["active", "expiring", "expired"] } },
      ],
    })
  })

  it("keys the query by vendor only, so a range change does not refetch", () => {
    expect(queryKeys.reports.byRebateType("all")).toEqual(["reports", "by-rebate-type", "all"])
    expect(queryKeys.reports.byRebateType()).toEqual(queryKeys.reports.byRebateType("all"))
  })
})
