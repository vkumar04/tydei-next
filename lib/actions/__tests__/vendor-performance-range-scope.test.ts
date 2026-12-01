import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { summarizeVendorPerformance } from "@/lib/vendor/performance-summary"
import { PERIOD_RANGES, type PeriodRange } from "@/lib/dates/period-range"

type CogRow = { contractId: string; transactionDate: Date; extendedPrice: number }
type RebateRow = {
  contractId: string
  payPeriodEnd: Date | null
  rebateEarned: number
}

const NOW = new Date("2026-07-15T12:00:00Z")

const CONTRACTS = [
  {
    id: "c-legacy",
    name: "Legacy Spine",
    totalValue: 0,
    annualValue: 1_000_000,
    facility: { name: "Lighthouse Surgical Center" },
  },
  {
    id: "c-current",
    name: "Current Ortho",
    totalValue: 0,
    annualValue: 500_000,
    facility: { name: "Lighthouse Community Hospital" },
  },
]

const COG: CogRow[] = [
  { contractId: "c-legacy", transactionDate: new Date("2025-03-10T00:00:00"), extendedPrice: 500_000 },
  { contractId: "c-legacy", transactionDate: new Date("2025-10-10T00:00:00"), extendedPrice: 200_000 },
  { contractId: "c-legacy", transactionDate: new Date("2026-02-10T00:00:00"), extendedPrice: 100_000 },
  { contractId: "c-current", transactionDate: new Date("2026-05-10T00:00:00"), extendedPrice: 40_000 },
  { contractId: "c-current", transactionDate: new Date("2026-07-05T00:00:00"), extendedPrice: 39_000 },
]

const REBATES: RebateRow[] = [
  { contractId: "c-legacy", payPeriodEnd: new Date("2024-12-31T00:00:00"), rebateEarned: 600_000 },
  { contractId: "c-legacy", payPeriodEnd: new Date("2026-03-31T00:00:00"), rebateEarned: 4_000 },
  { contractId: "c-current", payPeriodEnd: new Date("2026-06-30T00:00:00"), rebateEarned: 6_000 },
  { contractId: "c-current", payPeriodEnd: new Date("2026-07-10T00:00:00"), rebateEarned: 2_000 },
  { contractId: "c-current", payPeriodEnd: new Date("2026-09-30T00:00:00"), rebateEarned: 50_000 },
  { contractId: "c-legacy", payPeriodEnd: null, rebateEarned: 7_777 },
]

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => CONTRACTS),
    },
    cOGRecord: {
      groupBy: vi.fn(
        async (args: {
          where: { transactionDate?: { gte?: Date; lte?: Date } }
        }) => {
          const { gte, lte } = args.where.transactionDate ?? {}
          const sums = new Map<string, number>()
          for (const r of COG) {
            if (gte && r.transactionDate < gte) continue
            if (lte && r.transactionDate > lte) continue
            sums.set(r.contractId, (sums.get(r.contractId) ?? 0) + r.extendedPrice)
          }
          return Array.from(sums.entries()).map(([contractId, total]) => ({
            contractId,
            _sum: { extendedPrice: total },
          }))
        },
      ),
    },
    rebate: {
      findMany: vi.fn(async () => REBATES),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: "v-1" },
    user: { id: "u-1" },
  })),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getVendorPerformanceContracts } from "@/lib/actions/vendor-analytics"

const EXPECTED: Record<PeriodRange, { spend: number; rebates: number }> = {
  mtd: { spend: 39_000, rebates: 2_000 },
  qtd: { spend: 39_000, rebates: 2_000 },
  ytd: { spend: 179_000, rebates: 12_000 },
  all: { spend: 879_000, rebates: 612_000 },
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("vendor performance — rebates and spend share the selected range", () => {
  it.each(PERIOD_RANGES)("%s: spend and rebates both come from the range", async (range) => {
    const rows = await getVendorPerformanceContracts("v-1", range)
    const summary = summarizeVendorPerformance(rows)
    expect(summary.totalActualSpend).toBe(EXPECTED[range].spend)
    expect(summary.totalRebatesEarned).toBe(EXPECTED[range].rebates)
    expect(summary.effectiveRatePct).toBeCloseTo(
      (EXPECTED[range].rebates / EXPECTED[range].spend) * 100,
      6,
    )
  })

  it("YTD effective rate is not lifetime rebates over YTD spend", async () => {
    const summary = summarizeVendorPerformance(
      await getVendorPerformanceContracts("v-1", "ytd"),
    )
    expect(summary.effectiveRatePct).toBeLessThan(100)
    expect(summary.totalRebatesEarned).not.toBe(EXPECTED.all.rebates)
  })

  it("per-contract rebateRate uses the same range for numerator and denominator", async () => {
    const rows = await getVendorPerformanceContracts("v-1", "ytd")
    const legacy = rows.find((r) => r.id === "c-legacy")
    const current = rows.find((r) => r.id === "c-current")
    expect(legacy?.rebateRate).toBe(4)
    expect(current?.rebateRate).toBe(10.13)
  })

  it("top rebate earner follows the range", async () => {
    const ytd = summarizeVendorPerformance(
      await getVendorPerformanceContracts("v-1", "ytd"),
    )
    const all = summarizeVendorPerformance(
      await getVendorPerformanceContracts("v-1", "all"),
    )
    expect(ytd.topContract?.id).toBe("c-current")
    expect(ytd.topContract?.rebateEarned).toBe(8_000)
    expect(all.topContract?.id).toBe("c-legacy")
    expect(all.topContract?.rebateEarned).toBe(604_000)
  })

  it("compliance stays on the canonical trailing-12-month window regardless of range", async () => {
    for (const range of PERIOD_RANGES) {
      const rows = await getVendorPerformanceContracts("v-1", range)
      expect(rows.find((r) => r.id === "c-legacy")?.compliance).toBe(30)
      expect(rows.find((r) => r.id === "c-current")?.compliance).toBe(15.8)
    }
  })

  it("an unknown range from the client falls back to YTD", async () => {
    const rows = await getVendorPerformanceContracts(
      "v-1",
      "decade" as PeriodRange,
    )
    expect(summarizeVendorPerformance(rows).totalRebatesEarned).toBe(
      EXPECTED.ytd.rebates,
    )
  })
})
