import { describe, it, expect, vi, beforeEach } from "vitest"

const { deleteManyMock, createManyMock } = vi.hoisted(() => ({
  deleteManyMock: vi.fn(),
  createManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    $executeRaw: vi.fn(async () => 0),
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn((await import("@/lib/db")).prisma),
    rebate: { findMany: vi.fn().mockResolvedValue([]), deleteMany: deleteManyMock, createMany: createManyMock },
    cOGRecord: {
      findMany: vi.fn().mockResolvedValue([
        { transactionDate: new Date(Date.UTC(2025, 5, 15)), extendedPrice: 10_000 },
      ]),
    },
  },
}))

import { recomputeThresholdAccrualForTerm } from "@/lib/contracts/recompute/threshold"

const baseTerm = {
  id: "term-units",
  evaluationPeriod: "annual" as const,
  effectiveStart: new Date(Date.UTC(2025, 0, 1)),
  effectiveEnd: new Date(Date.UTC(2025, 11, 31)),
  tiers: [
    {
      tierNumber: 1,
      tierName: null,
      spendMin: 80,
      spendMax: null,
      rebateValue: 10_000,
    },
  ],
}

beforeEach(() => {
  deleteManyMock.mockReset().mockResolvedValue({ count: 0 })
  createManyMock.mockReset().mockResolvedValue({ count: 0 })
})

describe("threshold dispatcher unit convention (percent 0-100)", () => {
  it("metricValue=85 (percent points) clears spendMin=80 → tier achieved", async () => {
    const r = await recomputeThresholdAccrualForTerm({
      contractId: "c",
      facilityId: "f",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
      metric: "complianceRate",
      metricValue: 85,
      term: baseTerm,
    })
    expect(r.inserted).toBe(1)
    expect(r.sumEarned).toBe(10_000)
  })

  it("metricValue=0.85 (fraction by mistake) does NOT clear spendMin=80 → no rebate", async () => {
    const r = await recomputeThresholdAccrualForTerm({
      contractId: "c",
      facilityId: "f",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
      metric: "complianceRate",
      metricValue: 0.85,
      term: baseTerm,
    })
    expect(r.inserted).toBe(0)
    expect(r.sumEarned).toBe(0)
  })

  it("market_share metric uses the same convention (currentMarketShare percent points)", async () => {
    const r = await recomputeThresholdAccrualForTerm({
      contractId: "c",
      facilityId: "f",
      contractEffectiveDate: new Date(Date.UTC(2025, 0, 1)),
      contractExpirationDate: new Date(Date.UTC(2025, 11, 31)),
      metric: "currentMarketShare",
      metricValue: 90,
      term: baseTerm,
    })
    expect(r.inserted).toBe(1)
    expect(r.sumEarned).toBe(10_000)
  })
})
