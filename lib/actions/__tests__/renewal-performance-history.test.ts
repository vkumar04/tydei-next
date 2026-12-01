/**
 * Tests for the renewals performance-history server action (W1.1).
 *
 * Guards two cases:
 *   1. ContractPeriod rows present → aggregated rows returned.
 *   2. Zero rows → `[]`, so the detail modal renders the "insufficient
 *      history" empty state instead of synthesizing numbers.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"

const { findManyMock, rebateFindManyMock, contractFindFirstMock } = vi.hoisted(
  () => ({
    findManyMock: vi.fn(),
    rebateFindManyMock: vi.fn(),
    contractFindFirstMock: vi.fn(),
  }),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contractPeriod: {
      findMany: findManyMock,
    },
    rebate: {
      findMany: rebateFindManyMock,
    },
    // 2026-06-09 audit BLOCKER fix: the action now derives tenant scope
    // from the session member and verifies contract ownership before
    // reading periods.
    member: {
      findFirst: vi.fn().mockResolvedValue({
        organization: { facility: { id: "fac-1" }, vendor: null },
      }),
    },
    contract: {
      findFirst: contractFindFirstMock,
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ user: { id: "u-1" } }),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T>(x: T) => x,
}))

import { getContractPerformanceHistory } from "@/lib/actions/renewals"

describe("getContractPerformanceHistory", () => {
  beforeEach(() => {
    findManyMock.mockReset()
    rebateFindManyMock.mockReset()
    rebateFindManyMock.mockResolvedValue([])
    contractFindFirstMock.mockReset()
    // Default: the contract IS owned by the session facility.
    contractFindFirstMock.mockResolvedValue({ id: "c-owned" })
  })

  it("returns [] when the contract is not owned by the session tenant", async () => {
    contractFindFirstMock.mockResolvedValue(null)
    const rows = await getContractPerformanceHistory("c-foreign")
    expect(rows).toEqual([])
    expect(findManyMock).not.toHaveBeenCalled()
    expect(rebateFindManyMock).not.toHaveBeenCalled()
  })

  it("returns [] when the contract has no ContractPeriod rows", async () => {
    findManyMock.mockResolvedValue([])
    const rows = await getContractPerformanceHistory("c-empty")
    expect(rows).toEqual([])
  })

  it("aggregates spend from ContractPeriod and earned from Rebate rows per year", async () => {
    findManyMock.mockResolvedValue([
      {
        periodStart: new Date("2024-01-01T00:00:00Z"),
        periodEnd: new Date("2024-06-30T00:00:00Z"),
        totalSpend: 400_000,
        rebateEarned: 15_000,
      },
      {
        periodStart: new Date("2024-07-01T00:00:00Z"),
        periodEnd: new Date("2024-12-31T00:00:00Z"),
        totalSpend: 600_000,
        rebateEarned: 25_000,
      },
      {
        periodStart: new Date("2025-01-01T00:00:00Z"),
        periodEnd: new Date("2025-06-30T00:00:00Z"),
        totalSpend: 550_000,
        rebateEarned: 22_000,
      },
    ])
    rebateFindManyMock.mockResolvedValue([
      {
        payPeriodEnd: new Date("2024-06-30T00:00:00Z"),
        rebateEarned: 12_000,
        collectionDate: null,
        rebateCollected: 0,
      },
      {
        payPeriodEnd: new Date("2024-12-31T00:00:00Z"),
        rebateEarned: 20_000,
        collectionDate: null,
        rebateCollected: 0,
      },
      {
        payPeriodEnd: new Date("2025-06-30T00:00:00Z"),
        rebateEarned: 18_000,
        collectionDate: null,
        rebateCollected: 0,
      },
      {
        payPeriodEnd: new Date("2099-12-31T00:00:00Z"),
        rebateEarned: 99_000,
        collectionDate: null,
        rebateCollected: 0,
      },
    ])

    const rows = await getContractPerformanceHistory("c-ok")
    expect(rows).toEqual([
      { year: 2024, spend: 1_000_000, rebate: 32_000, compliance: null },
      { year: 2025, spend: 550_000, rebate: 18_000, compliance: null },
      { year: 2099, spend: 0, rebate: 0, compliance: null },
    ])
  })
})
