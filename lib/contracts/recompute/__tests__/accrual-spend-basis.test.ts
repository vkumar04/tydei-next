import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const state = {
    contracts: new Map<string, Row>(),
    cog: [] as Row[],
    pricing: [] as Row[],
    created: [] as Row[],
  }
  const matches = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true
    for (const [key, cond] of Object.entries(where)) {
      if (key === "OR") {
        if (!(cond as Row[]).some((branch) => matches(row, branch))) return false
        continue
      }
      if (key === "AND") {
        if (!(cond as Row[]).every((branch) => matches(row, branch))) return false
        continue
      }
      const value = row[key]
      if (cond === undefined) continue
      if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as { in?: unknown[]; gte?: Date; lte?: Date }
        if (c.in && !c.in.includes(value)) return false
        if (c.gte && (value as Date).getTime() < c.gte.getTime()) return false
        if (c.lte && (value as Date).getTime() > c.lte.getTime()) return false
        continue
      }
      if (value !== cond) return false
    }
    return true
  }
  const rebate = {
    findMany: async () => [],
    deleteMany: async () => ({ count: 0 }),
    createMany: async ({ data }: { data: Row[] }) => {
      state.created.push(...data)
      return { count: data.length }
    },
    aggregate: async () => ({
      _sum: {
        rebateEarned: state.created.reduce((s, r) => s + Number(r.rebateEarned), 0),
      },
    }),
  }
  const tx = { $executeRaw: async () => 0, rebate }
  const prisma = {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    contract: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        state.contracts.get(where.id) ?? null,
      findMany: async () => [],
    },
    contractPricing: {
      count: async () => state.pricing.length,
      findMany: async () => state.pricing,
    },
    cOGRecord: {
      findMany: async ({ where }: { where: Row }) =>
        state.cog.filter((r) => matches(r, where)),
      groupBy: async () => [],
    },
    rebate,
  }
  return { state, prisma }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

import { recomputeAccrualForContractWithFacility } from "@/lib/contracts/recompute/accrual-engine"
import { computeThresholdAccrualForTerm } from "@/lib/contracts/recompute/threshold"

function spendContract(id: string, rate: number): Row {
  return {
    id,
    vendorId: "v-1",
    additionalVendorIds: [],
    facilityId: "f-1",
    contractType: "usage",
    effectiveDate: new Date("2025-01-01T00:00:00Z"),
    expirationDate: new Date("2025-12-31T00:00:00Z"),
    complianceRate: null,
    currentMarketShare: null,
    capitalLineItems: [],
    productCategory: null,
    terms: [
      {
        id: `${id}-term`,
        termName: "Spend",
        termType: "spend_rebate",
        appliesTo: "all_products",
        categories: [],
        cptCodes: [],
        rebateMethod: "cumulative",
        evaluationPeriod: "annual",
        effectiveStart: null,
        effectiveEnd: null,
        spendBaseline: null,
        baselineType: null,
        growthOnly: false,
        tiers: [
          {
            tierNumber: 1,
            tierName: null,
            spendMin: 0,
            spendMax: null,
            rebateValue: rate,
            rebateType: "percent_of_spend",
          },
        ],
      },
    ],
  }
}

const cog = (
  extendedPrice: number,
  contractId: string | null,
  matchStatus: string,
  extra: Row = {},
): Row => ({
  facilityId: "f-1",
  vendorId: "v-1",
  transactionDate: new Date("2025-05-15T00:00:00Z"),
  extendedPrice,
  quantity: 1,
  category: null,
  contractId,
  matchStatus,
  ...extra,
})

beforeEach(() => {
  h.state.contracts.clear()
  h.state.cog = []
  h.state.pricing = []
  h.state.created = []
})

describe("A1 + A2 — a contract accrues on its vendors' spend in scope, unmatched or matched to it", () => {
  beforeEach(() => {
    h.state.contracts.set("c-a", spendContract("c-a", 0.03))
    h.state.contracts.set("c-b", spendContract("c-b", 0.05))
    h.state.cog = [
      cog(100_000, "c-a", "on_contract"),
      cog(20_000, "c-a", "price_variance"),
      cog(40_000, "c-b", "on_contract"),
      cog(60_000, null, "off_contract_item"),
      cog(70_000, null, "on_contract", { vendorId: "v-9" }),
    ]
  })

  it("contract A earns 3% × ($120,000 matched to it + $60,000 unmatched) = $5,400 and leaves out B's rows and other vendors", async () => {
    const r = await recomputeAccrualForContractWithFacility("c-a", "f-1")
    expect(h.state.created).toHaveLength(1)
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(5_400, 6)
    expect(h.state.created[0].termId).toBe("c-a-term")
    expect(h.state.created[0].notes).toContain("on $180000.00")
    expect(r.sumEarned).toBeCloseTo(5_400, 6)
  })

  it("an unmatched row pays on every contract of the same vendor: B earns 5% × ($40,000 + $60,000) = $5,000", async () => {
    await recomputeAccrualForContractWithFacility("c-b", "f-1")
    expect(h.state.created).toHaveLength(1)
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(5_000, 6)
    expect(h.state.created[0].notes).toContain("on $100000.00")
  })

  it("counts unmatched rows whatever their match status", async () => {
    h.state.cog = [
      cog(10_000, null, "pending"),
      cog(10_000, null, "unknown_vendor"),
      cog(10_000, null, "out_of_scope"),
    ]
    await recomputeAccrualForContractWithFacility("c-a", "f-1")
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(900, 6)
  })

  it("a grouped contract counts every vendor in its group, matched to it or unmatched, never another contract's rows", async () => {
    h.state.contracts.set("c-g", {
      ...spendContract("c-g", 0.03),
      contractType: "grouped",
      additionalVendorIds: ["v-2"],
    })
    h.state.cog = [
      cog(20_000, "c-g", "on_contract", { vendorId: "v-2" }),
      cog(5_000, null, "off_contract_item", { vendorId: "v-2" }),
      cog(9_000, "c-other", "on_contract", { vendorId: "v-2" }),
    ]
    await recomputeAccrualForContractWithFacility("c-g", "f-1")
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(750, 6)
  })

  it("keeps a category-scoped term to its categories", async () => {
    const scoped = spendContract("c-s", 0.1)
    const terms = scoped.terms as Row[]
    terms[0] = { ...terms[0], appliesTo: "specific_category", categories: ["Knees"] }
    h.state.contracts.set("c-s", scoped)
    h.state.cog = [
      cog(10_000, null, "pending", { category: "Knees" }),
      cog(50_000, null, "pending", { category: "Hips" }),
    ]
    await recomputeAccrualForContractWithFacility("c-s", "f-1")
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(1_000, 6)
  })
})

describe("F5 — an unmatched carved SKU counts toward the tier, is not paid by the ladder, and is not paid by the carve-out term", () => {
  const carvedContract = (): Row => {
    const c = spendContract("c-c", 0.01)
    const terms = c.terms as Row[]
    terms[0] = {
      ...terms[0],
      tiers: [
        { tierNumber: 1, tierName: null, spendMin: 0, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
        { tierNumber: 2, tierName: null, spendMin: 100_000, spendMax: null, rebateValue: 0.05, rebateType: "percent_of_spend" },
      ],
    }
    terms.push({
      id: "c-c-carve",
      termName: "Carve-Out",
      termType: "carve_out",
      appliesTo: "specific_items",
      categories: [],
      cptCodes: [],
      rebateMethod: "cumulative",
      evaluationPeriod: "annual",
      effectiveStart: null,
      effectiveEnd: null,
      spendBaseline: null,
      baselineType: null,
      growthOnly: false,
      tiers: [],
    })
    return c
  }
  const rows = (withUnmatchedCarved: boolean): Row[] => [
    cog(80_000, "c-c", "on_contract", { vendorItemNo: "SKU-A" }),
    cog(10_000, "c-c", "on_contract", { vendorItemNo: "SKU-C", unitCost: 1_000, quantity: 10 }),
    ...(withUnmatchedCarved
      ? [cog(30_000, null, "pending", { vendorItemNo: "SKU-C", unitCost: 1_000, quantity: 30 })]
      : []),
  ]
  const run = async (withUnmatchedCarved: boolean) => {
    h.state.created = []
    h.state.contracts.set("c-c", carvedContract())
    h.state.pricing = [
      { id: "p-1", vendorItemNo: "SKU-C", carveOutPercent: 0.1, createdAt: new Date("2025-01-01T00:00:00Z") },
    ]
    h.state.cog = rows(withUnmatchedCarved)
    await recomputeAccrualForContractWithFacility("c-c", "f-1")
    const isCarve = (r: Row) => r.termId === "c-c-carve"
    return {
      spend: h.state.created.filter((r) => !isCarve(r)),
      carve: h.state.created.filter(isCarve),
    }
  }
  const sum = (list: Row[]) => list.reduce((s, r) => s + Number(r.rebateEarned), 0)

  it("qualifies on $120,000 (tier 2) but pays 5% on the $80,000 that is not carved", async () => {
    const { spend } = await run(true)
    expect(spend).toHaveLength(1)
    expect(Number(spend[0].rebateEarned)).toBeCloseTo(4_000, 6)
  })

  it("the carve-out term pays the matched carved row only", async () => {
    const withRow = await run(true)
    const without = await run(false)
    expect(sum(withRow.carve)).toBeGreaterThan(0)
    expect(sum(withRow.carve)).toBeCloseTo(sum(without.carve), 6)
  })
})

describe("E6 + A1 — market-share stub keeps percent thresholds and pays on the vendor's spend in scope", () => {
  const SHARE = "Share Cat"
  const TERM = {
    id: "term-ms",
    evaluationPeriod: "annual",
    effectiveStart: null,
    effectiveEnd: null,
    termType: "market_share",
    vendorId: "v-1",
    vendorIds: ["v-1"],
    categoryName: null,
    appliesTo: "specific_category",
    categories: [SHARE],
    tiers: [
      { tierNumber: 1, tierName: "T1", spendMin: 40, spendMax: 59.99, rebateValue: 0.01, rebateType: "percent_of_spend" },
      { tierNumber: 2, tierName: "T2", spendMin: 60, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
    ],
  }

  it("a 2025-01-01 → 2025-06-30 stub at 54.5% share stays tier 1: 1% × ($50,000 matched + $10,000 unmatched) = $600", async () => {
    h.state.cog = [
      cog(50_000, "c-ms", "on_contract", { category: SHARE }),
      cog(10_000, null, "off_contract_item", { category: SHARE }),
      cog(50_000, null, "off_contract_item", { category: SHARE, vendorId: "v-2" }),
      cog(90_000, null, "off_contract_item", {
        category: SHARE,
        vendorId: "v-2",
        transactionDate: new Date("2025-08-15T00:00:00Z"),
      }),
    ]
    const w = await computeThresholdAccrualForTerm({
      contractId: "c-ms",
      facilityId: "f-1",
      contractEffectiveDate: new Date("2025-01-01T00:00:00Z"),
      contractExpirationDate: new Date("2025-06-30T00:00:00Z"),
      metric: "currentMarketShare",
      metricValue: null,
      term: TERM,
    })
    expect(w.rows).toHaveLength(1)
    const row = w.rows[0]
    expect((row.payPeriodStart as Date).toISOString().slice(0, 10)).toBe("2025-01-01")
    expect((row.payPeriodEnd as Date).toISOString().slice(0, 10)).toBe("2025-06-30")
    expect(row.notes).toContain("currentMarketShare=54.5% (period) · tier 1")
    expect(row.notes).toContain("spend=$60000.00")
    expect(row.notes).toContain("stub to 2025-06-30")
    expect(Number(row.rebateEarned)).toBeCloseTo(600, 6)
    expect(row.termId).toBe("term-ms")
  })
})
