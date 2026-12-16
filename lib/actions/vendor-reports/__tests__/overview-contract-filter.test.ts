import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

function matches(row: Row, where: unknown): boolean {
  if (where === null || typeof where !== "object") return true
  return Object.entries(where as Row).every(([key, cond]) => {
    if (key === "AND") return (cond as unknown[]).every((w) => matches(row, w))
    if (key === "OR") return (cond as unknown[]).some((w) => matches(row, w))
    if (key === "NOT") return !matches(row, cond)
    const value = row[key]
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const op = cond as Row
      if ("in" in op) return (op.in as unknown[]).includes(value)
      if ("has" in op) return Array.isArray(value) && value.includes(op.has)
      if ("not" in op) return value !== op.not
      if ("gte" in op || "lte" in op) {
        const t = (value as Date).getTime()
        if (op.gte && t < (op.gte as Date).getTime()) return false
        if (op.lte && t > (op.lte as Date).getTime()) return false
        return true
      }
      return true
    }
    return value === cond
  })
}

const state = vi.hoisted(() => ({
  caller: { vendorId: "v-a", divisionIds: undefined as string[] | undefined },
}))

const contract = (
  id: string,
  vendorId: string,
  vendorDivisionId: string | null,
  totalValue: number,
  additionalVendorIds: string[] = [],
) => ({
  id,
  vendorId,
  vendorDivisionId,
  additionalVendorIds,
  facilityId: "fac-1",
  contractFacilities: [] as { facilityId: string }[],
  contractType: "usage",
  tieInCapitalContractId: null,
  status: "active",
  expirationDate: new Date("2030-12-31T00:00:00Z"),
  totalValue,
})

const CONTRACTS: Row[] = [
  contract("c-1", "v-a", null, 100_000),
  contract("c-2", "v-a", null, 50_000),
  contract("c-div2", "v-a", "div-2", 70_000),
  contract("c-grouped", "v-b", null, 900_000, ["v-a"]),
  contract("c-lead", "v-a", null, 40_000, ["v-c"]),
]

const at = new Date("2026-02-15T00:00:00Z")
const REBATES = [
  { id: "r-1", contractId: "c-1", rebateEarned: 1_000, payPeriodEnd: at },
  { id: "r-2", contractId: "c-2", rebateEarned: 500, payPeriodEnd: at },
  { id: "r-div2", contractId: "c-div2", rebateEarned: 700, payPeriodEnd: at },
  { id: "r-grouped", contractId: "c-grouped", rebateEarned: 9_000, payPeriodEnd: at },
]

const COG: Row[] = [
  { vendorId: "v-a", facilityId: "fac-1", contractId: "c-1", matchStatus: "on_contract", transactionDate: at, extendedPrice: 10_000 },
  { vendorId: "v-a", facilityId: "fac-1", contractId: "c-2", matchStatus: "on_contract", transactionDate: at, extendedPrice: 4_000 },
  { vendorId: "v-a", facilityId: "fac-1", contractId: null, matchStatus: "pending", transactionDate: at, extendedPrice: 2_000 },
  { vendorId: "v-a", facilityId: "fac-1", contractId: "c-grouped", matchStatus: "on_contract", transactionDate: at, extendedPrice: 30_000 },
  { vendorId: "v-a", facilityId: "fac-1", contractId: "c-lead", matchStatus: "on_contract", transactionDate: at, extendedPrice: 3_000 },
  { vendorId: "v-c", facilityId: "fac-1", contractId: "c-lead", matchStatus: "price_variance", transactionDate: at, extendedPrice: 6_000 },
  { vendorId: "v-c", facilityId: "fac-1", contractId: "c-lead", matchStatus: "pending", transactionDate: at, extendedPrice: 99_000 },
  { vendorId: "v-c", facilityId: "fac-2", contractId: "c-lead", matchStatus: "on_contract", transactionDate: at, extendedPrice: 77_000 },
]

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: state.caller.vendorId, name: "Caller" },
    user: { id: "u-1" },
    divisionIds: state.caller.divisionIds,
  })),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async ({ where }: { where: unknown }) =>
        CONTRACTS.filter((c) => matches(c, where)),
      ),
    },
    rebate: {
      findMany: vi.fn(async ({ where }: { where: Row & { contract: unknown } }) => {
        const { contract: contractWhere, ...rest } = where
        return REBATES.filter((r) => {
          const c = CONTRACTS.find((x) => x.id === r.contractId)
          return c !== undefined && matches(c, contractWhere) && matches(r, rest)
        }).map((r) => ({ ...r, contract: CONTRACTS.find((c) => c.id === r.contractId) }))
      }),
    },
    cOGRecord: {
      findMany: vi.fn(async ({ where }: { where: unknown }) =>
        COG.filter((r) => matches(r, where)),
      ),
      groupBy: vi.fn(async ({ where }: { where: unknown }) => {
        const groups = new Map<string, { contractId: unknown; transactionDate: unknown; _sum: { extendedPrice: number } }>()
        for (const r of COG.filter((x) => matches(x, where))) {
          const key = `${String(r.contractId)}|${(r.transactionDate as Date).toISOString()}`
          const g = groups.get(key) ?? { contractId: r.contractId, transactionDate: r.transactionDate, _sum: { extendedPrice: 0 } }
          g._sum.extendedPrice += r.extendedPrice as number
          groups.set(key, g)
        }
        return [...groups.values()]
      }),
    },
  },
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T): T => x }))

import { getVendorReportsOverview } from "@/lib/actions/vendor-reports/overview"

const range = {
  dateFrom: new Date("2026-01-01T00:00:00Z"),
  dateTo: new Date("2026-03-31T00:00:00Z"),
}

const spendOf = (trend: { spend: number }[]) => trend.reduce((s, m) => s + m.spend, 0)

beforeEach(() => {
  state.caller = { vendorId: "v-a", divisionIds: undefined }
})

describe("vendor Reports Overview contract filter", () => {
  it("totals every primary-owned contract when no contract is picked", async () => {
    const data = await getVendorReportsOverview(range)
    expect(data.stats.totalContracts).toBe(4)
    expect(data.stats.totalValue).toBe(260_000)
    expect(data.stats.totalRebates).toBe(2_200)
  })

  it("narrows contracts, value, rebates and spend to the picked contract", async () => {
    const data = await getVendorReportsOverview({ ...range, contractId: "c-1" })
    expect(data.stats.totalContracts).toBe(1)
    expect(data.stats.totalValue).toBe(100_000)
    expect(data.stats.totalRebates).toBe(1_000)
    expect(spendOf(data.monthlyTrend)).toBe(10_000)
  })

  it("treats 'all' as no contract filter", async () => {
    const data = await getVendorReportsOverview({ ...range, contractId: "all" })
    expect(data.stats.totalContracts).toBe(4)
  })

  it("shows no financials for a contract the vendor is only a grouped secondary on", async () => {
    const data = await getVendorReportsOverview({ ...range, contractId: "c-grouped" })
    expect(data.stats.totalContracts).toBe(0)
    expect(data.stats.totalValue).toBe(0)
    expect(data.stats.totalRebates).toBe(0)
    expect(spendOf(data.monthlyTrend)).toBe(0)
  })

  it("shows no financials for another division's contract", async () => {
    state.caller = { vendorId: "v-a", divisionIds: ["div-1"] }
    const hidden = await getVendorReportsOverview({ ...range, contractId: "c-div2" })
    expect(hidden.stats.totalContracts).toBe(0)
    expect(hidden.stats.totalRebates).toBe(0)
    const all = await getVendorReportsOverview(range)
    expect(all.stats.totalContracts).toBe(3)
    expect(all.stats.totalRebates).toBe(1_500)
  })

  it("counts a grouped secondary vendor's tagged purchases on the primary's picked contract", async () => {
    const data = await getVendorReportsOverview({ ...range, contractId: "c-lead" })
    expect(data.stats.totalContracts).toBe(1)
    expect(spendOf(data.monthlyTrend)).toBe(9_000)
  })
})

describe("vendor Reports Overview without a range", () => {
  it("stops the spend trend at today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"))
    const extra: Row[] = [
      { vendorId: "v-a", facilityId: "fac-1", contractId: "c-1", matchStatus: "on_contract", transactionDate: new Date("2026-12-05T00:00:00Z"), extendedPrice: 1_000 },
      { vendorId: "v-a", facilityId: "fac-1", contractId: "c-1", matchStatus: "on_contract", transactionDate: new Date("2026-12-28T00:00:00Z"), extendedPrice: 50_000 },
    ]
    COG.push(...extra)
    try {
      const all = await getVendorReportsOverview()
      expect(all.monthlyTrend.at(-1)?.spend).toBe(1_000)
      const picked = await getVendorReportsOverview({ contractId: "c-1" })
      expect(picked.monthlyTrend.at(-1)?.spend).toBe(1_000)
    } finally {
      COG.splice(COG.length - extra.length, extra.length)
      vi.useRealTimers()
    }
  })
})

describe("vendor Reports Overview with a range ending after today", () => {
  it("leaves out purchases dated after today inside the range", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"))
    const extra: Row[] = [
      { vendorId: "v-a", facilityId: "fac-1", contractId: "c-1", matchStatus: "on_contract", transactionDate: new Date("2026-12-05T00:00:00Z"), extendedPrice: 1_000 },
      { vendorId: "v-a", facilityId: "fac-1", contractId: "c-1", matchStatus: "on_contract", transactionDate: new Date("2026-12-28T00:00:00Z"), extendedPrice: 50_000 },
    ]
    COG.push(...extra)
    try {
      const window = {
        dateFrom: new Date("2026-12-01T00:00:00Z"),
        dateTo: new Date("2026-12-31T00:00:00Z"),
      }
      const all = await getVendorReportsOverview(window)
      expect(spendOf(all.monthlyTrend)).toBe(1_000)
      const picked = await getVendorReportsOverview({ ...window, contractId: "c-1" })
      expect(spendOf(picked.monthlyTrend)).toBe(1_000)
    } finally {
      COG.splice(COG.length - extra.length, extra.length)
      vi.useRealTimers()
    }
  })
})
