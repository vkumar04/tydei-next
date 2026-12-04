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
  vendorId: string
  contractId: string | null
  matchStatus: string
  category: string
  transactionDate: Date
  extendedPrice: number
}

type RebateRow = { payPeriodStart: Date; payPeriodEnd: Date; rebateEarned: number }

type ContractRow = {
  id: string
  facilityId: string
  vendorId: string
  additionalVendorIds: string[]
  contractFacilities: { facilityId: string }[]
  terms: never[]
  rebates: RebateRow[]
}

let cogRows: CogRow[] = []
let contracts: ContractRow[] = []

type CogWhere = {
  facilityId?: string | { in: string[] }
  contractId?: string | { in: string[] }
  vendorId?: { in: string[] }
  OR?: Array<{ contractId: string | null }>
  matchStatus?: { in: string[] }
  category?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

function cogMatches(r: CogRow, w: CogWhere): boolean {
  const fac = w.facilityId
  if (typeof fac === "string" && r.facilityId !== fac) return false
  if (fac && typeof fac !== "string" && !fac.in.includes(r.facilityId)) return false
  if (typeof w.contractId === "string" && r.contractId !== w.contractId) return false
  if (
    w.contractId &&
    typeof w.contractId !== "string" &&
    (r.contractId === null || !w.contractId.in.includes(r.contractId))
  )
    return false
  if (w.vendorId && !w.vendorId.in.includes(r.vendorId)) return false
  if (w.OR && !w.OR.some((b) => b.contractId === r.contractId)) return false
  if (w.matchStatus && !w.matchStatus.in.includes(r.matchStatus)) return false
  if (w.category && !w.category.in.includes(r.category)) return false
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
    contractPricing: { groupBy: vi.fn(async () => []) },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async ({ by, where }: { by: string[]; where: CogWhere }) => {
        const rows = cogRows.filter((x) => cogMatches(x, where))
        if (by.join() === "category") {
          return [...new Set(rows.map((r) => r.category))].map((category) => ({ category }))
        }
        const byContract = by.includes("contractId")
        const groups = new Map<
          string,
          { contractId: string | null; transactionDate: Date; sum: number }
        >()
        for (const r of rows) {
          const key = `${byContract ? r.contractId : ""}|${r.transactionDate.toISOString()}`
          const g = groups.get(key) ?? {
            contractId: r.contractId,
            transactionDate: r.transactionDate,
            sum: 0,
          }
          g.sum += r.extendedPrice
          groups.set(key, g)
        }
        return [...groups.values()].map((g) => ({
          ...(byContract ? { contractId: g.contractId } : {}),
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
import { isAccrualSpendRow } from "@/lib/contracts/accrual-spend-filter"
import {
  formatRebateYield,
  rebateYieldCoverage,
  REBATE_YIELD_BASIS_NOTE,
} from "@/lib/dashboard/rebate-yield-display"
import { getVendorPerformance } from "@/lib/actions/vendor-analytics"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"

const ASOF = new Date("2026-12-04T12:00:00Z")
const YTD = new Date("2026-01-01T00:00:00Z")

function cog(
  vendorId: string,
  contractId: string | null,
  day: string,
  amount: number,
  matchStatus = contractId ? "on_contract" : "off_contract_item",
): CogRow {
  return {
    facilityId: "fac-1",
    vendorId,
    contractId,
    matchStatus,
    category: "Arthroscopy",
    transactionDate: new Date(`${day}T00:00:00Z`),
    extendedPrice: amount,
  }
}

const TAGGED_ROWS = [
  cog("v-arthrex", "c-arthrex", "2026-02-01", 600_000),
  cog("v-arthrex", "c-arthrex", "2026-05-01", 400_000),
  cog("v-arthrex", "c-arthrex", "2026-09-01", 900_000),
  cog("v-sn", "c-sn", "2025-08-01", 250_000),
  cog("v-sn", "c-sn", "2026-04-01", 250_000),
]

beforeEach(() => {
  contracts = [
    {
      id: "c-arthrex",
      facilityId: "fac-1",
      vendorId: "v-arthrex",
      additionalVendorIds: [],
      contractFacilities: [],
      terms: [],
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
      vendorId: "v-sn",
      additionalVendorIds: [],
      contractFacilities: [],
      terms: [],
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
    ...TAGGED_ROWS,
    cog("v-arthrex", null, "2026-03-01", 77_000),
    cog("v-arthrex", "c-other", "2026-04-01", 500_000),
    cog("v-sn", null, "2026-03-01", 100_000),
    cog("v-other", null, "2026-03-01", 2_000_000),
  ]
})

describe("dashboard rebate yield (s1-dash-rebate-yield)", () => {
  it("divides earned YTD by the vendor's spend in scope inside those rebates' own pay periods", async () => {
    const basis = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    expect(basis.rebateEarned).toBe(80_000)
    expect(basis.periodSpend).toBe(1_077_000 + 600_000)
    expect(basis.ratePct).toBeCloseTo((80_000 / 1_677_000) * 100, 10)
    expect(basis.contractCount).toBe(2)
    expect(rebateYieldCoverage(basis)).toBe("2 contracts")
    expect(rebateYieldCoverage({ contractCount: 1 })).toBe("1 contract")
    expect(rebateYieldCoverage({ contractCount: 0 })).toBeNull()
  })

  it("is earnedRebateRate per contract on the accrual basis, summed", async () => {
    const dashboard = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    const daily = (c: ContractRow): DailySpend[] =>
      cogRows
        .filter((r) => isAccrualSpendRow(r, { id: c.id, vendorIds: [c.vendorId] }))
        .map((r) => ({ day: r.transactionDate, spend: r.extendedPrice }))
    const expected = combineEarnedRateBases(
      contracts.map((c) => earnedRebateRate(c.rebates, daily(c), YTD, ASOF)),
    )
    expect(dashboard).toMatchObject(expected)
    expect(dashboard.contractCount).toBe(2)
  })

  it("is '—' when nothing was earned this year", async () => {
    contracts = []
    const basis = await loadFacilityRebateYield("fac-1", YTD, ASOF)
    expect(basis.ratePct).toBeNull()
    expect(formatRebateYield(basis)).toBe("—")
    expect(formatRebateYield({ ratePct: 5.333 })).toBe("5.33%")
  })

  it("the vendor performance rate equals the dashboard yield when every purchase is contract-tagged", async () => {
    cogRows = [...TAGGED_ROWS]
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

  it("the vendor rate stays on contract-tagged spend when the facility has unmatched purchases", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(ASOF)
    try {
      const { start } = getTrailing12MonthWindow(ASOF)
      const dashboard = await loadFacilityRebateYield("fac-1", start, ASOF)
      const vendor = await getVendorPerformance()
      expect(vendor.avgRebateRate).toBe(Math.round((80_000 / 1_500_000) * 100 * 100) / 100)
      expect(dashboard.ratePct).toBeCloseTo((80_000 / 1_677_000) * 100, 10)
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
