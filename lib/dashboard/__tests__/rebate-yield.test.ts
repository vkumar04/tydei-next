import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v-1" },
    divisionIds: undefined,
  })),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

type CogRow = {
  facilityId: string
  contractId: string
  matchStatus: string
  transactionDate: Date
  extendedPrice: number
}

type RebateRow = { payPeriodStart: Date; payPeriodEnd: Date; rebateEarned: number }

type ContractRow = {
  id: string
  facilityId: string
  contractFacilities: { facilityId: string }[]
  rebates: RebateRow[]
}

let cogRows: CogRow[] = []
let contracts: ContractRow[] = []

type CogWhere = {
  facilityId?: string | { in: string[] }
  contractId?: { in: string[] }
  matchStatus?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

function cogMatches(r: CogRow, w: CogWhere): boolean {
  const fac = w.facilityId
  if (typeof fac === "string" && r.facilityId !== fac) return false
  if (fac && typeof fac !== "string" && !fac.in.includes(r.facilityId)) return false
  if (w.contractId && !w.contractId.in.includes(r.contractId)) return false
  if (w.matchStatus && !w.matchStatus.in.includes(r.matchStatus)) return false
  if (w.transactionDate?.gte && r.transactionDate < w.transactionDate.gte) return false
  if (w.transactionDate?.lte && r.transactionDate > w.transactionDate.lte) return false
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => contracts),
      count: vi.fn(async () => contracts.length),
      groupBy: vi.fn(async () => []),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async ({ where }: { where: CogWhere }) => {
        const groups = new Map<string, { contractId: string; transactionDate: Date; sum: number }>()
        for (const r of cogRows.filter((x) => cogMatches(x, where))) {
          const key = `${r.contractId}|${r.transactionDate.toISOString()}`
          const g = groups.get(key) ?? { contractId: r.contractId, transactionDate: r.transactionDate, sum: 0 }
          g.sum += r.extendedPrice
          groups.set(key, g)
        }
        return [...groups.values()].map((g) => ({
          contractId: g.contractId,
          transactionDate: g.transactionDate,
          _sum: { extendedPrice: g.sum },
        }))
      }),
    },
  },
}))

import { loadFacilityRebateYield } from "@/lib/dashboard/rebate-yield"
import {
  combineEarnedRateBases,
  earnedRebateRate,
  type DailySpend,
} from "@/lib/contracts/contract-matched-spend"
import {
  formatRebateYield,
  rebateYieldCoverage,
  REBATE_YIELD_BASIS_NOTE,
} from "@/lib/dashboard/rebate-yield-display"
import { getVendorPerformance } from "@/lib/actions/vendor-analytics"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"

const ASOF = new Date("2026-12-04T12:00:00Z")
const YTD = new Date("2026-01-01T00:00:00Z")

function cog(contractId: string, day: string, amount: number, matchStatus = "on_contract"): CogRow {
  return {
    facilityId: "fac-1",
    contractId,
    matchStatus,
    transactionDate: new Date(`${day}T00:00:00Z`),
    extendedPrice: amount,
  }
}

beforeEach(() => {
  contracts = [
    {
      id: "c-arthrex",
      facilityId: "fac-1",
      contractFacilities: [],
      rebates: [
        {
          payPeriodStart: new Date("2026-01-01T00:00:00Z"),
          payPeriodEnd: new Date("2026-06-30T00:00:00Z"),
          rebateEarned: 50_000,
        },
      ],
    },
    {
      id: "c-sn",
      facilityId: "fac-1",
      contractFacilities: [],
      rebates: [
        {
          payPeriodStart: new Date("2025-07-01T00:00:00Z"),
          payPeriodEnd: new Date("2026-06-30T00:00:00Z"),
          rebateEarned: 30_000,
        },
      ],
    },
  ]
  cogRows = [
    cog("c-arthrex", "2026-02-01", 600_000),
    cog("c-arthrex", "2026-05-01", 400_000),
    cog("c-arthrex", "2026-09-01", 900_000),
    cog("c-arthrex", "2026-03-01", 77_000, "off_contract"),
    cog("c-sn", "2025-08-01", 250_000),
    cog("c-sn", "2026-04-01", 250_000),
  ]
})

describe("dashboard rebate yield (s1-dash-rebate-yield)", () => {
  it("divides earned YTD by matched spend inside those rebates' own pay periods", async () => {
    const basis = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    expect(basis.rebateEarned).toBe(80_000)
    expect(basis.periodSpend).toBe(1_500_000)
    expect(basis.ratePct).toBeCloseTo((80_000 / 1_500_000) * 100, 10)
    expect(basis.contractCount).toBe(2)
    expect(rebateYieldCoverage(basis)).toBe("2 contracts")
    expect(rebateYieldCoverage({ contractCount: 1 })).toBe("1 contract")
    expect(rebateYieldCoverage({ contractCount: 0 })).toBeNull()
  })

  it("matches the vendor performance basis (earnedRebateRate per contract, summed)", async () => {
    const dashboard = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    const daily = (id: string): DailySpend[] =>
      cogRows
        .filter((r) => r.contractId === id && r.matchStatus === "on_contract")
        .map((r) => ({ day: r.transactionDate, spend: r.extendedPrice }))
    const vendorBasis = combineEarnedRateBases(
      contracts.map((c) => earnedRebateRate(c.rebates, daily(c.id), YTD, ASOF)),
    )
    expect(dashboard).toMatchObject(vendorBasis)
  })

  it("is '—' when nothing was earned this year", async () => {
    contracts = []
    const basis = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    expect(basis.ratePct).toBeNull()
    expect(formatRebateYield(basis)).toBe("—")
    expect(formatRebateYield({ ratePct: 5.333 })).toBe("5.33%")
  })

  it("the vendor performance rate equals the dashboard yield over the same window and data", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(ASOF)
    try {
      const { start } = getTrailing12MonthWindow(ASOF)
      const dashboard = await loadFacilityRebateYield("fac-1", start, ASOF)
      const vendor = await getVendorPerformance()
      expect(dashboard.ratePct).not.toBeNull()
      expect(vendor.avgRebateRate).toBe(Math.round(dashboard.ratePct! * 100) / 100)
    } finally {
      vi.useRealTimers()
    }
  })

  it("the dashboard tile prints the yield, its basis and its coverage", () => {
    const client = readFileSync(
      join(process.cwd(), "components/facility/dashboard/dashboard-client.tsx"),
      "utf8",
    )
    expect(client).toContain("formatRebateYield(kpi.rebateYieldYTD)")
    expect(client).toContain("rebateYieldCoverage(kpi.rebateYieldYTD)")
    expect(REBATE_YIELD_BASIS_NOTE).toContain("pay periods")
  })
})
