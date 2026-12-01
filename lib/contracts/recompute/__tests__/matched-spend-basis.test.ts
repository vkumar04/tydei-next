import { describe, it, expect, vi, beforeEach } from "vitest"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const state = {
    contracts: new Map<string, Row>(),
    cog: [] as Row[],
    created: [] as Row[],
  }
  const matches = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true
    for (const [key, cond] of Object.entries(where)) {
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
    contractPricing: { count: async () => 0, findMany: async () => [] },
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
  h.state.created = []
})

describe("E7 — each contract accrues only on COG rows matched to it", () => {
  beforeEach(() => {
    h.state.contracts.set("c-a", spendContract("c-a", 0.03))
    h.state.contracts.set("c-b", spendContract("c-b", 0.05))
    h.state.cog = [
      cog(100_000, "c-a", "on_contract"),
      cog(20_000, "c-a", "price_variance"),
      cog(40_000, "c-b", "on_contract"),
      cog(60_000, null, "off_contract_item"),
    ]
  })

  it("contract A earns 3% × ($100,000 on_contract + $20,000 price_variance) = $3,600, not 3% × $220,000 vendor-wide", async () => {
    const r = await recomputeAccrualForContractWithFacility("c-a", "f-1")
    expect(h.state.created).toHaveLength(1)
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(3_600, 6)
    expect(h.state.created[0].termId).toBe("c-a-term")
    expect(h.state.created[0].notes).toContain("on $120000.00")
    expect(r.sumEarned).toBeCloseTo(3_600, 6)
  })

  it("contract B on the same vendor earns 5% × $40,000 = $2,000 from its own matched rows only", async () => {
    await recomputeAccrualForContractWithFacility("c-b", "f-1")
    expect(h.state.created).toHaveLength(1)
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(2_000, 6)
    expect(h.state.created[0].notes).toContain("on $40000.00")
  })

  it("a grouped contract counts partner-vendor rows that were matched to it", async () => {
    h.state.contracts.set("c-g", {
      ...spendContract("c-g", 0.03),
      contractType: "grouped",
      additionalVendorIds: ["v-2"],
    })
    h.state.cog = [
      cog(20_000, "c-g", "on_contract", { vendorId: "v-2" }),
      cog(5_000, null, "off_contract_item", { vendorId: "v-2" }),
    ]
    await recomputeAccrualForContractWithFacility("c-g", "f-1")
    expect(Number(h.state.created[0].rebateEarned)).toBeCloseTo(600, 6)
  })
})

describe("E6 + E7 — market-share stub keeps percent thresholds and pays on matched spend", () => {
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

  it("a 2025-01-01 → 2025-06-30 stub at 54.5% share stays tier 1: 1% × $50,000 matched = $500", async () => {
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
    expect(row.notes).toContain("spend=$50000.00")
    expect(row.notes).toContain("stub to 2025-06-30")
    expect(Number(row.rebateEarned)).toBeCloseTo(500, 6)
    expect(row.termId).toBe("term-ms")
  })
})
