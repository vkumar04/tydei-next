import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { summarizeVendorPerformance } from "@/lib/vendor/performance-summary"
import { PERIOD_RANGES, type PeriodRange } from "@/lib/dates/period-range"

type CogRow = {
  contractId: string
  vendorId: string
  matchStatus: string
  transactionDate: Date
  extendedPrice: number
}
type RebateRow = {
  payPeriodStart: Date | null
  payPeriodEnd: Date | null
  rebateEarned: number
}

const NOW = new Date("2026-07-15T12:00:00Z")

const REBATES: Record<string, RebateRow[]> = {
  "c-legacy": [
    { payPeriodStart: new Date("2024-01-01T00:00:00Z"), payPeriodEnd: new Date("2024-12-31T00:00:00Z"), rebateEarned: 600_000 },
    { payPeriodStart: new Date("2026-01-01T00:00:00Z"), payPeriodEnd: new Date("2026-03-31T00:00:00Z"), rebateEarned: 4_000 },
    { payPeriodStart: null, payPeriodEnd: null, rebateEarned: 7_777 },
  ],
  "c-current": [
    { payPeriodStart: new Date("2026-04-01T00:00:00Z"), payPeriodEnd: new Date("2026-06-30T00:00:00Z"), rebateEarned: 6_000 },
    { payPeriodStart: new Date("2026-07-01T00:00:00Z"), payPeriodEnd: new Date("2026-07-10T00:00:00Z"), rebateEarned: 2_000 },
    { payPeriodStart: new Date("2026-07-01T00:00:00Z"), payPeriodEnd: new Date("2026-09-30T00:00:00Z"), rebateEarned: 50_000 },
  ],
}

const CONTRACTS = [
  {
    id: "c-legacy",
    name: "Legacy Spine",
    totalValue: 0,
    annualValue: 1_000_000,
    facilityId: "f-1",
    contractFacilities: [],
    facility: { name: "Lighthouse Surgical Center" },
    rebates: REBATES["c-legacy"],
  },
  {
    id: "c-current",
    name: "Current Ortho",
    totalValue: 0,
    annualValue: 500_000,
    facilityId: "f-2",
    contractFacilities: [],
    facility: { name: "Lighthouse Community Hospital" },
    rebates: REBATES["c-current"],
  },
]

const COG: CogRow[] = [
  { contractId: "c-legacy", vendorId: "v-1", matchStatus: "on_contract", transactionDate: new Date("2025-03-10T00:00:00Z"), extendedPrice: 500_000 },
  { contractId: "c-legacy", vendorId: "v-1", matchStatus: "on_contract", transactionDate: new Date("2025-10-10T00:00:00Z"), extendedPrice: 200_000 },
  { contractId: "c-legacy", vendorId: "v-1", matchStatus: "on_contract", transactionDate: new Date("2026-02-10T00:00:00Z"), extendedPrice: 100_000 },
  { contractId: "c-current", vendorId: "v-1", matchStatus: "on_contract", transactionDate: new Date("2026-05-10T00:00:00Z"), extendedPrice: 40_000 },
  { contractId: "c-current", vendorId: "v-1", matchStatus: "price_variance", transactionDate: new Date("2026-07-05T00:00:00Z"), extendedPrice: 39_000 },
  { contractId: "c-current", vendorId: "v-grouped", matchStatus: "on_contract", transactionDate: new Date("2026-06-01T00:00:00Z"), extendedPrice: 21_000 },
  { contractId: "c-current", vendorId: "v-1", matchStatus: "off_contract_item", transactionDate: new Date("2026-06-15T00:00:00Z"), extendedPrice: 1_000_000 },
]

type GroupByArgs = {
  by: string[]
  where: {
    contractId?: { in: string[] }
    matchStatus?: { in: string[] }
    transactionDate?: { gte?: Date; lte?: Date }
  }
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => CONTRACTS),
    },
    vendorDivision: { count: vi.fn(async () => 0) },
    cOGRecord: {
      groupBy: vi.fn(async (args: GroupByArgs) => {
        const { gte, lte } = args.where.transactionDate ?? {}
        const byDay = args.by.includes("transactionDate")
        const sums = new Map<string, { contractId: string; transactionDate: Date; total: number }>()
        for (const r of COG) {
          if (args.where.contractId && !args.where.contractId.in.includes(r.contractId)) continue
          if (args.where.matchStatus && !args.where.matchStatus.in.includes(r.matchStatus)) continue
          if (gte && r.transactionDate < gte) continue
          if (lte && r.transactionDate > lte) continue
          const key = byDay ? `${r.contractId}|${r.transactionDate.toISOString()}` : r.contractId
          const entry = sums.get(key) ?? { contractId: r.contractId, transactionDate: r.transactionDate, total: 0 }
          entry.total += r.extendedPrice
          sums.set(key, entry)
        }
        return Array.from(sums.values()).map((e) => ({
          contractId: e.contractId,
          ...(byDay ? { transactionDate: e.transactionDate } : {}),
          _sum: { extendedPrice: e.total },
        }))
      }),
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

const EXPECTED: Record<
  PeriodRange,
  { spend: number; rebates: number; rateBasis: number }
> = {
  mtd: { spend: 39_000, rebates: 2_000, rateBasis: 39_000 },
  qtd: { spend: 39_000, rebates: 2_000, rateBasis: 39_000 },
  ytd: { spend: 200_000, rebates: 12_000, rateBasis: 200_000 },
  all: { spend: 900_000, rebates: 612_000, rateBasis: 200_000 },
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
      (EXPECTED[range].rebates / EXPECTED[range].rateBasis) * 100,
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

  it("per-contract rebateRate divides earned rebates by matched spend in the same pay periods", async () => {
    const rows = await getVendorPerformanceContracts("v-1", "ytd")
    const legacy = rows.find((r) => r.id === "c-legacy")
    const current = rows.find((r) => r.id === "c-current")
    expect(legacy?.rebateRate).toBe(4)
    expect(current?.rebateRate).toBe(8)
    expect(current?.rateBasisSpend).toBe(100_000)
  })

  it("counts a grouped vendor's matched purchases and never unmatched rows", async () => {
    const rows = await getVendorPerformanceContracts("v-1", "ytd")
    const current = rows.find((r) => r.id === "c-current")
    expect(current?.actualSpend).toBe(100_000)
  })

  it("has no rate when no earned period has matched spend", async () => {
    const rows = await getVendorPerformanceContracts("v-1", "mtd")
    expect(rows.find((r) => r.id === "c-legacy")?.rebateRate).toBeNull()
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
      expect(rows.find((r) => r.id === "c-current")?.compliance).toBe(20)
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
