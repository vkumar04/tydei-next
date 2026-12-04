import { describe, it, expect, vi, beforeEach } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const state = vi.hoisted(() => ({
  divisionIds: undefined as string[] | undefined,
  cogRows: 0,
  cogSum: null as number | null,
}))

type Row = Record<string, unknown>

const FAR = new Date("2099-12-31")
const START = new Date("2024-01-01")

function contract(over: Row): Row {
  return {
    additionalVendorIds: [],
    vendorDivisionId: null,
    status: "active",
    effectiveDate: START,
    expirationDate: FAR,
    ...over,
  }
}

const contracts: Row[] = [
  contract({ id: "c-recon", vendorId: "v1", vendorDivisionId: "d-recon", facilityId: "f1", totalValue: 100 }),
  contract({ id: "c-instr", vendorId: "v1", vendorDivisionId: "d-instr", facilityId: "f2", totalValue: 1000 }),
  contract({ id: "c-none", vendorId: "v1", facilityId: "f1", totalValue: 10 }),
  contract({
    id: "c-grouped",
    vendorId: "v2",
    additionalVendorIds: ["v1"],
    vendorDivisionId: "d-v2",
    facilityId: "f3",
    totalValue: 50_000,
  }),
  contract({ id: "c-foreign", vendorId: "v3", facilityId: "f1", totalValue: 7_000 }),
]

const pending: Row[] = [
  { id: "p-sub-none", vendorId: "v1", status: "submitted", vendorDivisionId: null, totalValue: 200, pricingData: null },
  { id: "p-sub-recon", vendorId: "v1", status: "submitted", vendorDivisionId: "d-recon", totalValue: 30, pricingData: null },
  { id: "p-sub-instr", vendorId: "v1", status: "submitted", vendorDivisionId: "d-instr", totalValue: 4_000, pricingData: null },
  { id: "p-draft", vendorId: "v1", status: "draft", vendorDivisionId: null, totalValue: 12_373_813.9, pricingData: null },
  {
    id: "p-proposal",
    vendorId: "v1",
    status: "draft",
    vendorDivisionId: null,
    totalValue: 9_999_999,
    pricingData: { kind: "vendor_proposal" },
  },
  { id: "p-revision", vendorId: "v1", status: "revision_requested", vendorDivisionId: null, totalValue: 600, pricingData: null },
  { id: "p-approved", vendorId: "v1", status: "approved", vendorDivisionId: null, totalValue: 800, pricingData: null },
  { id: "p-rejected", vendorId: "v1", status: "rejected", vendorDivisionId: null, totalValue: 900, pricingData: null },
  { id: "p-foreign", vendorId: "v3", status: "submitted", vendorDivisionId: null, totalValue: 70_000, pricingData: null },
]

const facilities = ["f1", "f2", "f3"].map((id) => ({ id, name: id.toUpperCase() }))

function filterContracts(where: Row | undefined): Row[] {
  return contracts.filter((c) => matchesWhere(c, where))
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async ({ where, take }: { where?: Row; take?: number }) =>
        filterContracts(where)
          .slice(0, take ?? Infinity)
          .map((c) => ({ ...c, facility: { id: c.facilityId, name: String(c.facilityId) }, productCategory: null })),
      ),
      count: vi.fn(async ({ where }: { where?: Row }) => filterContracts(where).length),
      aggregate: vi.fn(async ({ where }: { where?: Row }) => ({
        _sum: { totalValue: filterContracts(where).reduce((s, r) => s + Number(r.totalValue), 0) },
      })),
      groupBy: vi.fn(async ({ where }: { where?: Row }) =>
        Array.from(new Set(filterContracts(where).map((r) => r.facilityId))).map((facilityId) => ({
          facilityId,
        })),
      ),
    },
    facility: {
      findMany: vi.fn(async ({ where }: { where?: { contracts?: { some?: Row } } }) => {
        const ids = new Set(filterContracts(where?.contracts?.some).map((c) => c.facilityId))
        return facilities.filter((f) => ids.has(f.id))
      }),
    },
    pendingContract: {
      aggregate: vi.fn(async ({ where }: { where?: Row }) => {
        const rows = pending.filter((p) => matchesWhere(p, where))
        return {
          _count: { _all: rows.length },
          _sum: { totalValue: rows.length ? rows.reduce((s, r) => s + Number(r.totalValue), 0) : null },
        }
      }),
    },
    rebate: { findMany: vi.fn(async () => []) },
    cOGRecord: {
      aggregate: vi.fn(async () => ({
        _count: { _all: state.cogRows },
        _sum: { extendedPrice: state.cogSum },
      })),
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
    },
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
vi.mock("@/lib/vendor/market-share", () => ({
  loadVendorMarketShare: vi.fn(async () => ({ summary: { sharePct: 0 } })),
}))
vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}))

import { loadVendorContractTotals } from "@/lib/vendor/contract-totals"
import { getVendorContracts } from "@/lib/actions/vendor-contracts"
import { getVendorDashboardStats } from "@/lib/actions/vendor-dashboard"
import { submittedForReviewLabel } from "@/lib/vendor/submitted-for-review-label"

const NOW = new Date("2026-12-04T12:00:00Z")

beforeEach(() => {
  state.divisionIds = undefined
  state.cogRows = 0
  state.cogSum = null
})

describe("loadVendorContractTotals — one owner of the vendor contract totals", () => {
  it("unrestricted: counts are wide, money is primary-only, and no submission is added", async () => {
    const totals = await loadVendorContractTotals("v1", undefined, NOW)
    expect(totals.contractCount).toBe(4)
    expect(totals.totalValue).toBe(1110)
    expect(totals.facilitiesServed).toBe(3)
    expect(totals.facilities.map((f) => f.id)).toEqual(["f1", "f2", "f3"])
  })

  it("the pending line counts only `submitted` rows; drafts, proposals, revision-requested, approved and rejected never count", async () => {
    const totals = await loadVendorContractTotals("v1", undefined, NOW)
    expect(totals.submittedForReview).toEqual({ count: 3, totalValue: 4230 })
  })

  it("a restricted caller sees only its own division's and undivisioned contracts and submissions", async () => {
    const totals = await loadVendorContractTotals("v1", ["d-recon"], NOW)
    expect(totals.contractCount).toBe(3)
    expect(totals.totalValue).toBe(110)
    expect(totals.facilities.map((f) => f.id)).toEqual(["f1", "f3"])
    expect(totals.submittedForReview).toEqual({ count: 2, totalValue: 230 })
  })

  it("a caller in no division sees only undivisioned submissions", async () => {
    const totals = await loadVendorContractTotals("v1", [], NOW)
    expect(totals.submittedForReview).toEqual({ count: 1, totalValue: 200 })
    expect(totals.totalValue).toBe(10)
  })

  it("a grouped secondary contract counts toward contracts and facilities but never toward Total Value", async () => {
    const totals = await loadVendorContractTotals("v1", undefined, NOW)
    expect(totals.totalValue).not.toBeGreaterThanOrEqual(50_000)
    expect(totals.facilities.map((f) => f.id)).toContain("f3")
  })

  it("never counts another vendor's submissions, and the label is omitted at zero", async () => {
    const totals = await loadVendorContractTotals("v3", undefined, NOW)
    expect(totals.submittedForReview).toEqual({ count: 1, totalValue: 70_000 })
    expect(submittedForReviewLabel({ count: 0, totalValue: 0 })).toBeNull()
    expect(submittedForReviewLabel({ count: 3, totalValue: 4230 })).toBe(
      "3 submitted for review · $4,230",
    )
  })
})

describe("the contracts hero and the dashboard agree", () => {
  it.each([
    ["unrestricted", undefined],
    ["restricted", ["d-recon"]],
    ["no division", []],
  ] as const)("%s: dashboard 'of N total' equals the hero's Total Contracts and pending line", async (_label, divisions) => {
    state.divisionIds = divisions === undefined ? undefined : [...divisions]
    const list = await getVendorContracts({})
    const stats = await getVendorDashboardStats()
    expect(stats.totalContracts).toBe(list.portfolio.contractCount)
    expect(stats.submittedForReview).toEqual(list.portfolio.submittedForReview)
  })

  it("sales basis follows the purchase row count, not the sum", async () => {
    expect((await getVendorDashboardStats()).salesBasis).toBe("contract_value")
    state.cogRows = 3
    state.cogSum = 0
    const netted = await getVendorDashboardStats()
    expect(netted.salesBasis).toBe("purchases")
    expect(netted.totalSpend).toBe(0)
  })

  it("the hero's Total Value excludes every submission, including a $12.4M draft", async () => {
    const list = await getVendorContracts({})
    expect(list.portfolio.totalValue).toBe(1110)
    expect(list.portfolio.contractCount).toBe(4)
    expect(list.portfolio.facilitiesServed).toBe(3)
  })
})
