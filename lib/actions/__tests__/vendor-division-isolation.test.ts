import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const state = vi.hoisted(() => ({
  divisionIds: undefined as string[] | undefined,
}))

type Row = Record<string, unknown>

const FAR = new Date("2099-12-31")
const START = new Date("2024-01-01")

const contracts: Row[] = [
  {
    id: "c-recon",
    name: "Recon Knees",
    vendorId: "v1",
    additionalVendorIds: [],
    vendorDivisionId: "d-recon",
    facilityId: "f1",
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    totalValue: 100,
    contractType: "usage",
    contractNumber: "R-1",
    description: null,
    updatedAt: new Date("2026-01-03"),
  },
  {
    id: "c-instr",
    name: "Instruments Power Tools",
    vendorId: "v1",
    additionalVendorIds: [],
    vendorDivisionId: "d-instr",
    facilityId: "f2",
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    totalValue: 1000,
    contractType: "usage",
    contractNumber: "I-1",
    description: null,
    updatedAt: new Date("2026-01-02"),
  },
  {
    id: "c-none",
    name: "Enterprise Agreement",
    vendorId: "v1",
    additionalVendorIds: [],
    vendorDivisionId: null,
    facilityId: "f1",
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    totalValue: 10,
    contractType: "usage",
    contractNumber: "E-1",
    description: null,
    updatedAt: new Date("2026-01-01"),
  },
  {
    id: "c-grouped",
    name: "Group Purchasing",
    vendorId: "v2",
    additionalVendorIds: ["v1"],
    vendorDivisionId: "d-v2-only",
    facilityId: "f3",
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    totalValue: 1,
    contractType: "grouped",
    contractNumber: "G-1",
    description: "primary vendor negotiating notes",
    notes: "renewal strategy",
    annualValue: 999,
    updatedAt: new Date("2025-12-31"),
  },
  {
    id: "c-foreign",
    name: "Other Vendor",
    vendorId: "v3",
    additionalVendorIds: [],
    vendorDivisionId: null,
    facilityId: "f1",
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    totalValue: 5000,
    contractType: "usage",
    contractNumber: "X-1",
    description: null,
    updatedAt: new Date("2025-12-30"),
  },
]

const byId = new Map(contracts.map((c) => [c.id as string, c]))

const rebates: Row[] = [
  { contractId: "c-recon", rebateEarned: 7, payPeriodEnd: new Date("2025-06-30") },
  { contractId: "c-instr", rebateEarned: 700, payPeriodEnd: new Date("2025-06-30") },
  { contractId: "c-none", rebateEarned: 3, payPeriodEnd: new Date("2025-06-30") },
  { contractId: "c-grouped", rebateEarned: 50000, payPeriodEnd: new Date("2025-06-30") },
].map((r) => ({ ...r, contract: byId.get(r.contractId as string) }))

const facilities: Row[] = ["f1", "f2", "f3"].map((id) => ({
  id,
  name: id.toUpperCase(),
  contracts: { some: undefined },
}))

function filter(where: Row | undefined): Row[] {
  return contracts.filter((c) => matchesWhere(c, where))
}

function withRelations(c: Row): Row {
  return {
    ...c,
    facility: { id: c.facilityId, name: String(c.facilityId).toUpperCase() },
    vendor: { id: c.vendorId, name: String(c.vendorId).toUpperCase(), logoUrl: null },
    vendorDivision: c.vendorDivisionId ? { id: c.vendorDivisionId, name: "Div" } : null,
    productCategory: null,
    terms: [],
    documents: [],
    periods: [],
    changeProposals: [],
    rebates: [],
    pricingItems: [],
  }
}

function notFound(): Error {
  return Object.assign(new Error("No Contract found"), { code: "P2025" })
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async ({ where, take }: { where?: Row; take?: number }) =>
        filter(where).slice(0, take ?? Infinity).map(withRelations),
      ),
      findFirst: vi.fn(async ({ where }: { where?: Row }) => {
        const row = filter(where)[0]
        return row ? withRelations(row) : null
      }),
      findFirstOrThrow: vi.fn(async ({ where }: { where?: Row }) => {
        const row = filter(where)[0]
        if (!row) throw notFound()
        return withRelations(row)
      }),
      count: vi.fn(async ({ where }: { where?: Row }) => filter(where).length),
      aggregate: vi.fn(async ({ where }: { where?: Row }) => {
        const rows = filter(where)
        return {
          _count: { id: rows.length },
          _sum: { totalValue: rows.reduce((s, r) => s + Number(r.totalValue), 0) },
        }
      }),
      groupBy: vi.fn(async ({ where }: { where?: Row }) => {
        const ids = new Set(filter(where).map((r) => r.facilityId))
        return Array.from(ids).map((facilityId) => ({ facilityId }))
      }),
    },
    rebate: {
      findMany: vi.fn(async ({ where }: { where?: Row }) =>
        rebates.filter((r) => matchesWhere(r, where)),
      ),
    },
    facility: {
      findMany: vi.fn(async ({ where }: { where?: { contracts?: { some?: Row } } }) => {
        const some = where?.contracts?.some
        const ids = new Set(filter(some).map((c) => c.facilityId))
        return facilities
          .filter((f) => ids.has(f.id))
          .map((f) => ({ id: f.id, name: f.name }))
      }),
    },
    pendingContract: {
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({ _count: { _all: 0 }, _sum: { totalValue: null } })),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _count: { _all: 0 }, _sum: { extendedPrice: null } })),
      groupBy: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: null } })),
      findFirst: vi.fn(async () => null),
    },
    alert: { findMany: vi.fn(async () => []) },
    contractPricing: { groupBy: vi.fn(async () => []) },
    contractTerm: { findMany: vi.fn(async () => []) },
    pOLineItem: { findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => state.divisionIds),
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v1", name: "V1" },
    user: { id: "u1" },
    divisionIds: state.divisionIds,
  })),
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({ vendor: { id: "v1", name: "V1" }, user: { id: "u1" } })),
}))
vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}))

import { getVendorContracts, getVendorContractDetail } from "@/lib/actions/vendor-contracts"
import {
  getVendorContractStatusBreakdown,
  getVendorDashboardStats,
  getVendorRecentContracts,
} from "@/lib/actions/vendor-dashboard"
import { getVendorReportContracts } from "@/lib/actions/vendor-reports/contracts-list"
import { buildVendorChatTools } from "@/lib/ai/tools"
import { getVendorContractPricing } from "@/lib/actions/pricing-files"
import { getVendorContractPeriods } from "@/lib/actions/contract-periods"
import { getVendorAccrualTimeline } from "@/lib/actions/contracts/accrual"
import { getVendorCarveOutRebate } from "@/lib/actions/contracts/carve-out"
import { getVendorContractPerformanceHistory } from "@/lib/actions/contracts/performance-history"
import { getVendorRebateCalculationAudit } from "@/lib/actions/vendor-reports/audit-trail"
import { getContractDcfBundle } from "@/lib/actions/contract-dcf-links"
import { getVendorReportData as getVendorTypedReportData } from "@/lib/actions/vendor-reports/report-data"
import { getVendorContractRoster, getVendorRebateStatement } from "@/lib/actions/vendor-reports"
import { getVendorRebateBreakdownByType } from "@/lib/actions/vendor-reports/by-rebate-type"
import { getVendorSpendTrend } from "@/lib/actions/vendor-dashboard"
import { getVendorRenewalRiskBatch } from "@/lib/actions/analytics/vendor-renewal-risk-batch"

const RESTRICTED = ["d-recon"]

beforeEach(() => {
  state.divisionIds = undefined
})

async function listIds(): Promise<string[]> {
  const res = await getVendorContracts({})
  return (res.contracts as { id: string }[]).map((c) => c.id).sort()
}

describe("vendor division isolation", () => {
  it("unrestricted callers see every owned and grouped contract", async () => {
    expect(await listIds()).toEqual(["c-grouped", "c-instr", "c-none", "c-recon"])
  })

  it("a restricted caller sees own-division, division-less, and grouped contracts only", async () => {
    state.divisionIds = RESTRICTED
    expect(await listIds()).toEqual(["c-grouped", "c-none", "c-recon"])
    const res = await getVendorContracts({})
    expect(res.portfolio.contractCount).toBe(3)
    expect(res.portfolio.totalValue).toBe(110)
    expect(res.portfolio.facilities.map((f: { id: string }) => f.id).sort()).toEqual([
      "f1",
      "f3",
    ])
  })

  it("a caller attached to no divisions still sees division-less contracts", async () => {
    state.divisionIds = []
    expect(await listIds()).toEqual(["c-grouped", "c-none"])
  })

  it("detail 404s for another division's contract and renders an own-division one", async () => {
    state.divisionIds = RESTRICTED
    await expect(getVendorContractDetail("c-instr")).rejects.toMatchObject({ code: "P2025" })
    const own = await getVendorContractDetail("c-recon")
    expect(own.id).toBe("c-recon")
    const shared = await getVendorContractDetail("c-none")
    expect(shared.id).toBe("c-none")
  })

  it("a secondary vendor on a grouped contract keeps the list row but gets 404 on financial detail", async () => {
    expect(await listIds()).toContain("c-grouped")
    await expect(getVendorContractDetail("c-grouped")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorContractPricing("c-grouped")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorContractPeriods("c-grouped")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorAccrualTimeline("c-grouped")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorCarveOutRebate("c-grouped")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorContractPerformanceHistory("c-grouped")).rejects.toMatchObject({
      code: "P2025",
    })
    const tools = buildVendorChatTools({ vendorId: "v1", userId: "u1", divisionIds: undefined })
    const exec = (tools.getContractPerformance as unknown as {
      execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<unknown>
    }).execute
    expect(await exec({ contractId: "c-grouped" }, { toolCallId: "t", messages: [] })).toEqual({
      error: "Contract not found",
    })
  })

  it("financial detail still 404s for another division's contract of the primary vendor", async () => {
    state.divisionIds = RESTRICTED
    await expect(getVendorContractPricing("c-instr")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorContractPeriods("c-instr")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorAccrualTimeline("c-instr")).rejects.toMatchObject({ code: "P2025" })
    await expect(getVendorCarveOutRebate("c-instr")).rejects.toMatchObject({ code: "P2025" })
  })

  it("detail never leaks a foreign vendor's contract", async () => {
    await expect(getVendorContractDetail("c-foreign")).rejects.toMatchObject({ code: "P2025" })
  })

  it("dashboard numbers exclude other divisions", async () => {
    state.divisionIds = RESTRICTED
    const stats = await getVendorDashboardStats()
    expect(stats.totalContracts).toBe(3)
    expect(stats.activeContracts).toBe(3)
    expect(stats.totalRebates).toBe(10)
    expect(stats.totalSpend).toBe(110)
    expect(stats.salesBasis).toBe("contract_value")

    state.divisionIds = undefined
    const all = await getVendorDashboardStats()
    expect(all.totalContracts).toBe(4)
    expect(all.totalRebates).toBe(710)
  })

  it("status breakdown and recent contracts exclude other divisions", async () => {
    state.divisionIds = RESTRICTED
    const breakdown = await getVendorContractStatusBreakdown()
    expect(breakdown.active).toBe(3)
    const recent = await getVendorRecentContracts()
    expect(recent.map((c: { id: string }) => c.id)).not.toContain("c-instr")
  })

  it("the reports contract picker excludes other divisions", async () => {
    state.divisionIds = RESTRICTED
    const rows = await getVendorReportContracts()
    expect(rows.map((r) => r.id).sort()).toEqual(["c-grouped", "c-none", "c-recon"])
    expect(rows.filter((r) => r.isPrimary).map((r) => r.id).sort()).toEqual(["c-none", "c-recon"])
  })

  it("AI chat tools refuse another division's contract", async () => {
    const tools = buildVendorChatTools({ vendorId: "v1", userId: "u1", divisionIds: RESTRICTED })
    const exec = (tools.getContractPerformance as unknown as {
      execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<unknown>
    }).execute
    expect(await exec({ contractId: "c-instr" }, { toolCallId: "t", messages: [] })).toEqual({
      error: "Contract not found",
    })
    const ok = (await exec({ contractId: "c-recon" }, { toolCallId: "t", messages: [] })) as {
      name?: string
    }
    expect(ok.name).toBe("Recon Knees")
  })

  it("AI market-share tool only counts visible contracts at a facility", async () => {
    const tools = buildVendorChatTools({ vendorId: "v1", userId: "u1", divisionIds: RESTRICTED })
    const exec = (tools.getMarketShareAnalysis as unknown as {
      execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<unknown>
    }).execute
    expect(await exec({ facilityId: "f2" }, { toolCallId: "t", messages: [] })).toEqual({
      error: "No relationship with that facility",
    })
    const f1 = (await exec({ facilityId: "f1" }, { toolCallId: "t", messages: [] })) as {
      contractCount: number
    }
    expect(f1.contractCount).toBe(2)
  })

  describe("a grouped secondary vendor", () => {
    it("gets 404 on the rebate audit, DCF bundle and renewal-risk detail", async () => {
      await expect(getVendorRebateCalculationAudit("c-grouped")).resolves.toBeNull()
      await expect(getContractDcfBundle("c-grouped")).rejects.toThrow("Contract not found")
      await expect(getVendorRenewalRiskBatch(["c-grouped"])).rejects.toThrow("not accessible")
    })

    it("still reads the audit for its own contract", async () => {
      const audit = await getVendorRebateCalculationAudit("c-recon")
      expect(audit).toBeTruthy()
    })

    it("keeps the grouped row in the contract list with its values redacted", async () => {
      const res = await getVendorContracts({})
      const rows = res.contracts as unknown as { id: string; totalValue: number; financialsRestricted: boolean }[]
      const grouped = rows.find((r) => r.id === "c-grouped")
      expect(grouped).toMatchObject({ totalValue: null, financialsRestricted: true })
      expect(grouped).not.toHaveProperty("description")
      expect(grouped).not.toHaveProperty("notes")
      expect(grouped).not.toHaveProperty("annualValue")
      expect(rows.find((r) => r.id === "c-recon")).toMatchObject({
        totalValue: 100,
        financialsRestricted: false,
      })
      expect(res.portfolio.contractCount).toBe(4)
      expect(res.portfolio.totalValue).toBe(1110)
    })

    it("is excluded from dashboard money while still counted", async () => {
      const stats = await getVendorDashboardStats()
      expect(stats.totalContracts).toBe(4)
      expect(stats.totalRebates).toBe(710)
      expect(stats.totalSpend).toBe(1110)
      const trend = await getVendorSpendTrend({ dateFrom: "2025-01-01", dateTo: "2025-12-31" })
      const rebateTotal = (trend as { rebate: number }[]).reduce((s, r) => s + r.rebate, 0)
      expect(rebateTotal).toBe(710)
    })

    it("is omitted from report rows and rebate aggregates", async () => {
      const typed = await getVendorTypedReportData({
        reportType: "grouped",
        dateFrom: "2025-01-01",
        dateTo: "2025-12-31",
      })
      expect(typed.contracts).toEqual([])
      const roster = await getVendorContractRoster()
      expect(roster.map((r) => r.id)).not.toContain("c-grouped")
      const statement = await getVendorRebateStatement("2025-01-01", "2025-12-31")
      expect(JSON.stringify(statement)).not.toContain("c-grouped")
      const byType = await getVendorRebateBreakdownByType()
      expect(JSON.stringify(byType)).not.toContain("50000")
    })
  })
})
