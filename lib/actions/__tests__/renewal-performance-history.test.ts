import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  findManyMock,
  rebateFindManyMock,
  contractFindFirstMock,
  memberFindFirstMock,
  accrualDailyMock,
  matchedDailyMock,
} = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  rebateFindManyMock: vi.fn(),
  contractFindFirstMock: vi.fn(),
  memberFindFirstMock: vi.fn(),
  accrualDailyMock: vi.fn(),
  matchedDailyMock: vi.fn(),
}))

const OWNED_CONTRACT = {
  id: "c-owned",
  vendorId: "v-1",
  additionalVendorIds: [],
  facilityId: "fac-1",
  contractFacilities: [],
  effectiveDate: new Date("2024-01-01T00:00:00Z"),
  expirationDate: new Date("2027-12-31T00:00:00Z"),
  terms: [{ appliesTo: "all_products", categories: [] }],
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contractPeriod: {
      findMany: findManyMock,
    },
    rebate: {
      findMany: rebateFindManyMock,
    },
    member: {
      findFirst: memberFindFirstMock,
    },
    contract: {
      findFirst: contractFindFirstMock,
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn().mockResolvedValue({ user: { id: "u-1" } }),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/contracts/contract-accrual-spend", () => ({
  loadContractsAccrualDailySpend: accrualDailyMock,
}))

vi.mock("@/lib/contracts/contract-matched-spend", () => ({
  loadContractsMatchedDailySpend: matchedDailyMock,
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
    contractFindFirstMock.mockResolvedValue(OWNED_CONTRACT)
    memberFindFirstMock.mockReset()
    memberFindFirstMock.mockResolvedValue({
      organization: { facility: { id: "fac-1" }, vendor: null },
    })
    accrualDailyMock.mockReset()
    accrualDailyMock.mockResolvedValue(new Map())
    matchedDailyMock.mockReset()
    matchedDailyMock.mockResolvedValue(new Map())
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

  it("takes per-year spend from the facility accrual basis when there are no ContractPeriod rows", async () => {
    findManyMock.mockResolvedValue([])
    accrualDailyMock.mockResolvedValue(
      new Map([
        [
          "c-owned",
          [
            { day: new Date("2025-03-10T00:00:00Z"), spend: 1_200_000 },
            { day: new Date("2025-11-02T00:00:00Z"), spend: 900_000 },
            { day: new Date("2026-02-14T00:00:00Z"), spend: 2_400_000 },
          ],
        ],
      ]),
    )
    rebateFindManyMock.mockResolvedValue([
      {
        payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
        rebateEarned: 420_000,
        collectionDate: null,
        rebateCollected: 0,
      },
    ])

    const rows = await getContractPerformanceHistory("c-owned")
    expect(rows).toEqual([
      { year: 2025, spend: 2_100_000, rebate: 420_000, compliance: null },
      { year: 2026, spend: 2_400_000, rebate: 0, compliance: null },
    ])
    const [contracts, callerFacilityId, window] = accrualDailyMock.mock.calls[0]!
    expect(contracts).toEqual([OWNED_CONTRACT])
    expect(callerFacilityId).toBe("fac-1")
    expect(window.from).toEqual(OWNED_CONTRACT.effectiveDate)
    expect(window.to.getTime()).toBeLessThanOrEqual(Date.now())
    expect(matchedDailyMock).not.toHaveBeenCalled()
  })

  it("uses contract-tagged spend for a vendor caller", async () => {
    memberFindFirstMock.mockResolvedValue({
      organization: { facility: null, vendor: { id: "v-1" } },
    })
    findManyMock.mockResolvedValue([])
    matchedDailyMock.mockResolvedValue(
      new Map([["c-owned", [{ day: new Date("2025-05-01T00:00:00Z"), spend: 300_000 }]]]),
    )
    const rows = await getContractPerformanceHistory("c-owned")
    expect(rows).toEqual([{ year: 2025, spend: 300_000, rebate: 0, compliance: null }])
    expect(accrualDailyMock).not.toHaveBeenCalled()
  })

  it("does not load COG spend when ContractPeriod rows exist", async () => {
    findManyMock.mockResolvedValue([
      {
        periodStart: new Date("2024-01-01T00:00:00Z"),
        periodEnd: new Date("2024-12-31T00:00:00Z"),
        totalSpend: 400_000,
      },
    ])
    await getContractPerformanceHistory("c-owned")
    expect(accrualDailyMock).not.toHaveBeenCalled()
    expect(matchedDailyMock).not.toHaveBeenCalled()
  })
})
