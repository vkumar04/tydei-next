import { describe, it, expect, vi, beforeEach } from "vitest"

const { findManyMock, countMock, aggregateMock, rebateAggregateMock } =
  vi.hoisted(() => ({
    findManyMock: vi.fn(),
    countMock: vi.fn().mockResolvedValue(0),
    aggregateMock: vi
      .fn()
      .mockResolvedValue({ _sum: { totalValue: 0, annualValue: 0 } }),
    rebateAggregateMock: vi
      .fn()
      .mockResolvedValue({ _sum: { rebateEarned: 0 } }),
  }))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: findManyMock,
      count: countMock,
      aggregate: aggregateMock,
    },
    rebate: { aggregate: rebateAggregateMock },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "u-1" },
  }),
}))

import { getContractStats } from "@/lib/actions/contracts/stats"

const DAY = 24 * 60 * 60 * 1000
const inDays = (n: number) => new Date(Date.now() + n * DAY)
const row = (status: string, expiresInDays: number, effectiveInDays = -365) => ({
  status,
  effectiveDate: inDays(effectiveInDays),
  expirationDate: inDays(expiresInDays),
})
const many = (n: number, make: () => ReturnType<typeof row>) =>
  Array.from({ length: n }, make)

const BIG_PORTFOLIO = [
  ...many(31, () => row("active", 400)),
  ...many(6, () => row("expiring", 60)),
  ...many(5, () => row("expired", -30)),
  ...many(2, () => row("draft", 400, 30)),
  ...many(1, () => row("pending", 400, 30)),
]

beforeEach(() => {
  vi.clearAllMocks()
  findManyMock.mockResolvedValue(BIG_PORTFOLIO)
  countMock.mockResolvedValue(0)
  aggregateMock.mockResolvedValue({
    _sum: { totalValue: 0, annualValue: 0 },
  })
  rebateAggregateMock.mockResolvedValue({ _sum: { rebateEarned: 0 } })
})

describe("getContractStats — hero numbers are scope-wide", () => {
  it("counts every active contract, not just the first page", async () => {
    const stats = await getContractStats({})
    expect(stats.activeContracts).toBe(31)
    expect(stats.totalContracts).toBe(45)
  })

  it("derives total, active and expiring-soon from ONE scoped query", async () => {
    await getContractStats({})
    expect(findManyMock).toHaveBeenCalledTimes(1)
    expect(countMock).not.toHaveBeenCalled()
    const call = findManyMock.mock.calls[0][0]
    expect(call.select).toEqual({
      status: true,
      effectiveDate: true,
      expirationDate: true,
    })
    expect(JSON.stringify(call.where)).toContain("fac-1")
  })

  it("does not count a stored-active contract past its expiration date as Active", async () => {
    findManyMock.mockResolvedValueOnce([
      ...many(4, () => row("active", 400)),
      row("active", -49),
    ])
    const stats = await getContractStats({})
    expect(stats.totalContracts).toBe(5)
    expect(stats.activeContracts).toBe(4)
    expect(stats.expiringSoon).toBe(0)
  })

  it("counts expiring-soon inside the 30-day hero window only", async () => {
    findManyMock.mockResolvedValueOnce([
      row("active", 10),
      row("expiring", 25),
      row("active", 45),
      row("active", 89),
      row("active", 91),
      row("expiring", 150),
      row("active", -3),
      row("expired", 10),
    ])
    const stats = await getContractStats({})
    expect(stats.expiringSoonWindowDays).toBe(30)
    expect(stats.expiringSoon).toBe(2)
  })

  it("applies the requested facilityScope to every hero number", async () => {
    await getContractStats({ facilityScope: "shared" })
    for (const mock of [findManyMock, aggregateMock]) {
      expect(JSON.stringify(mock.mock.calls[0][0].where)).toContain(
        "isMultiFacility",
      )
    }
  })

  it("sums the YTD rebate ledger over the SAME contracts the counts describe", async () => {
    await getContractStats({ facilityScope: "shared" })
    const rebateWhere = rebateAggregateMock.mock.calls[0][0].where
    expect(JSON.stringify(rebateWhere.contract)).toBe(
      JSON.stringify(findManyMock.mock.calls[0][0].where),
    )
    expect(rebateWhere.facilityId).toBe("fac-1")
  })

  it("floors the rebate window at the calendar year the card's label claims", async () => {
    const stats = await getContractStats({})
    expect(stats.totalRebates).toBe(0)
    const { payPeriodEnd } = rebateAggregateMock.mock.calls[0][0].where as {
      payPeriodEnd: { gte: Date; lte: Date }
    }
    expect(payPeriodEnd.gte.getMonth()).toBe(0)
    expect(payPeriodEnd.gte.getDate()).toBe(1)
    expect(payPeriodEnd.gte.getFullYear()).toBe(payPeriodEnd.lte.getFullYear())
  })

  it("coalesces a null _sum (no rows in scope) instead of leaking null", async () => {
    aggregateMock.mockResolvedValueOnce({
      _sum: { totalValue: null, annualValue: null },
    })
    rebateAggregateMock.mockResolvedValueOnce({ _sum: { rebateEarned: null } })
    const stats = await getContractStats({})
    expect(stats.totalValue).toBe(0)
    expect(stats.totalRebates).toBe(0)
  })

  it("converts Decimal sums to numbers rather than concatenating them", async () => {
    const decimalish = {
      toString: () => "1500.50",
      valueOf: () => 1500.5,
    } as unknown as number
    aggregateMock.mockResolvedValueOnce({
      _sum: { totalValue: decimalish, annualValue: null },
    })
    const stats = await getContractStats({})
    expect(typeof stats.totalValue).toBe("number")
    expect(stats.totalValue).toBeCloseTo(1500.5)
  })

  it("keeps money and counts on the same scope ('all' drops the facility filter everywhere)", async () => {
    aggregateMock.mockResolvedValueOnce({
      _sum: { totalValue: 1234, annualValue: 0 },
    })
    const stats = await getContractStats({ facilityScope: "all" })
    expect(stats.totalValue).toBe(1234)
    for (const mock of [findManyMock, aggregateMock]) {
      expect(JSON.stringify(mock.mock.calls[0][0].where)).not.toContain(
        '"facilityId":"fac-1"',
      )
    }
  })
})
