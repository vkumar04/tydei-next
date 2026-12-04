import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const state = { cog: [] as Row[], contract: null as Row | null, caller: "f-1" }
  const condOk = (value: unknown, cond: unknown): boolean => {
    if (cond === undefined) return true
    if (cond === null) return value === null || value === undefined
    if (typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; gte?: Date; lte?: Date; not?: unknown }
      if (c.in && !c.in.includes(value)) return false
      if (c.gte && !(value instanceof Date && value >= c.gte)) return false
      if (c.lte && !(value instanceof Date && value <= c.lte)) return false
      if ("not" in c && c.not === null && (value === null || value === undefined)) return false
      return true
    }
    return value === cond
  }
  const match = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([k, cond]) => {
      if (k === "OR") return (cond as Row[]).some((w) => match(row, w))
      if (k === "AND") return (cond as Row[]).every((w) => match(row, w))
      return condOk(row[k], cond)
    })
  const sum = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.extendedPrice), 0)
  const ownedByCaller = () =>
    state.contract !== null &&
    (state.contract.facilityId === state.caller ||
      (state.contract.contractFacilities as { facilityId: string }[]).some(
        (cf) => cf.facilityId === state.caller,
      ))
  const prisma = {
    contract: {
      findUniqueOrThrow: async () => {
        if (!ownedByCaller()) throw new Error("not found")
        return state.contract
      },
      findUnique: async () => (ownedByCaller() ? state.contract : null),
      findFirst: async () => (ownedByCaller() ? state.contract : null),
    },
    contractPeriod: {
      findFirst: async () => null,
      aggregate: async () => ({ _sum: { totalSpend: null } }),
      groupBy: async () => [],
    },
    cOGRecord: {
      findMany: async ({ where }: { where: Row }) => state.cog.filter((r) => match(r, where)),
      aggregate: async ({ where }: { where: Row }) => ({
        _sum: { extendedPrice: sum(state.cog.filter((r) => match(r, where))), quantity: null },
        _max: { transactionDate: null },
      }),
      groupBy: async ({ by, where }: { by: string[]; where: Row }) => {
        const rows = state.cog.filter((r) => match(r, where))
        if (by.length === 1 && by[0] === "category") {
          return [...new Set(rows.map((r) => r.category))].map((category) => ({ category }))
        }
        if (by.length === 1 && by[0] === "vendorItemNo") {
          const items = [...new Set(rows.map((r) => r.vendorItemNo))]
          return items.map((vendorItemNo) => ({
            vendorItemNo,
            _sum: { extendedPrice: sum(rows.filter((r) => r.vendorItemNo === vendorItemNo)) },
          }))
        }
        if (by.length === 1 && by[0] === "contractId") {
          const ids = [...new Set(rows.map((r) => r.contractId))]
          return ids.map((contractId) => ({
            contractId,
            _sum: { extendedPrice: sum(rows.filter((r) => r.contractId === contractId)) },
          }))
        }
        return []
      },
    },
    vendor: { findMany: async () => [] },
    contractPricing: { findMany: async () => [] },
    categoryMapping: { findMany: async () => [] },
  }
  return { state, prisma }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: h.state.caller, healthSystemId: null },
    user: { id: "u-1" },
  })),
}))
vi.mock("@/lib/categories/resolve", () => ({
  loadConfirmedCategoryMap: vi.fn(async () => new Map()),
  applyConfirmedCategoryMapToNames: (names: string[]) => names,
}))

import { getContract } from "@/lib/actions/contracts/get-contract"
import { getOffContractSpend } from "@/lib/actions/contracts/off-contract-spend"

const recent = (daysAgo: number) => new Date(Date.now() - daysAgo * 24 * 3600 * 1000)

const cog = (facilityId: string, extendedPrice: number, extra: Row = {}): Row => ({
  facilityId,
  vendorId: "v-1",
  contractId: "c-1",
  category: "Spine",
  vendorItemNo: `sku-${facilityId}`,
  matchStatus: "on_contract",
  transactionDate: recent(30),
  extendedPrice,
  ...extra,
})

beforeEach(() => {
  h.state.caller = "f-1"
  h.state.contract = {
    id: "c-1",
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "f-1",
    contractFacilities: [{ facilityId: "f-2" }],
    effectiveDate: recent(400),
    expirationDate: recent(-400),
    terms: [
      {
        id: "t-1",
        appliesTo: "all_products",
        categories: [],
        effectiveStart: null,
        effectiveEnd: null,
        evaluationPeriod: "annual",
        tiers: [],
      },
    ],
    rebates: [],
    contractCategories: [],
    productCategory: null,
    documents: [],
    periods: [],
  }
  h.state.cog = [
    cog("f-1", 100_000),
    cog("f-2", 40_000),
    cog("f-3", 999_000),
  ]
})

describe("a shared contract's detail page reads spend from every participating facility", () => {
  it("currentSpend and term-scoped spend equal the sum across the contract's facilities", async () => {
    const detail = await getContract("c-1")
    expect(detail.currentSpend).toBe(140_000)
    expect(detail.currentSpendSource).toBe("contract")
    expect(detail.termScopedSpend["t-1"]).toBe(140_000)
  })

  it("is the same figure whichever participating facility opens it", async () => {
    const fromPrimary = await getContract("c-1")
    h.state.caller = "f-2"
    const fromSecondary = await getContract("c-1")
    expect(fromSecondary.currentSpend).toBe(fromPrimary.currentSpend)
    expect(fromSecondary.termScopedSpend).toEqual(fromPrimary.termScopedSpend)
  })

  it("labels unmatched vendor spend as the vendor tier, scoped to the participating facilities and never another contract's lines", async () => {
    h.state.cog = [
      ...h.state.cog.map((r) => ({ ...r, contractId: null, matchStatus: "off_contract_item" })),
      cog("f-1", 55_000, { contractId: "c-other" }),
      cog("f-2", 7_000, { vendorId: "v-other", contractId: null, matchStatus: "off_contract_item" }),
    ]
    const detail = await getContract("c-1")
    expect(detail.currentSpendSource).toBe("vendor")
    expect(detail.currentSpend).toBe(140_000)
    expect(detail.termScopedSpend["t-1"]).toBe(140_000)
    expect("vendorScopeSpend" in detail).toBe(false)
  })

  it("the on/off-contract card counts the contract's spend at every participating facility", async () => {
    const card = await getOffContractSpend("c-1")
    expect(card.onContract).toBe(140_000)
    expect(card.topOnContract.map((i) => i.vendorItemNo).sort()).toEqual(["sku-f-1", "sku-f-2"])
  })
})
