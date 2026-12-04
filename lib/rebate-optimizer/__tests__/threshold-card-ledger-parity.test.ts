import { describe, it, expect, vi } from "vitest"

type CogRow = {
  facilityId: string
  vendorId: string
  contractId: string | null
  matchStatus: string
  extendedPrice: number
  quantity: number
  vendorItemNo: string
  category: string
  transactionDate: Date
}
type CogWhere = {
  facilityId?: string | { in: string[] }
  contractId?: string | null
  OR?: CogWhere[]
  matchStatus?: { in: string[] }
  vendorId?: { in: string[] }
  category?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

const q1 = (day: number) => new Date(Date.UTC(2026, 1, day))
const cogRows: CogRow[] = [
  { facilityId: "fac-1", vendorId: "v-ms", contractId: "c-ms", matchStatus: "on_contract", extendedPrice: 40_000, quantity: 10, vendorItemNo: "SKU-A", category: "Spine", transactionDate: q1(3) },
  { facilityId: "fac-1", vendorId: "v-ms", contractId: "c-ms", matchStatus: "price_variance", extendedPrice: 10_000, quantity: 5, vendorItemNo: "SKU-C", category: "Spine", transactionDate: q1(10) },
  { facilityId: "fac-1", vendorId: "v-ms", contractId: null, matchStatus: "off_contract_item", extendedPrice: 10_000, quantity: 2, vendorItemNo: "SKU-Z", category: "Spine", transactionDate: q1(12) },
  { facilityId: "fac-1", vendorId: "v-other", contractId: null, matchStatus: "off_contract_item", extendedPrice: 40_000, quantity: 8, vendorItemNo: "SKU-Y", category: "Spine", transactionDate: q1(14) },
  { facilityId: "fac-1", vendorId: "v-ms", contractId: "c-ms", matchStatus: "on_contract", extendedPrice: 20_000, quantity: 4, vendorItemNo: "SKU-T", category: "Trauma", transactionDate: q1(16) },
  { facilityId: "fac-other", vendorId: "v-ms", contractId: "c-ms", matchStatus: "on_contract", extendedPrice: 90_000, quantity: 9, vendorItemNo: "SKU-A", category: "Spine", transactionDate: q1(5) },
]

function matches(r: CogRow, where: CogWhere): boolean {
  const f = where.facilityId
  if (typeof f === "string" && r.facilityId !== f) return false
  if (f && typeof f === "object" && !f.in.includes(r.facilityId)) return false
  if (where.contractId !== undefined && r.contractId !== where.contractId) return false
  if (where.OR && !where.OR.some((branch) => matches(r, branch))) return false
  if (where.matchStatus && !where.matchStatus.in.includes(r.matchStatus)) return false
  if (where.vendorId && !where.vendorId.in.includes(r.vendorId)) return false
  if (where.category && !where.category.in.includes(r.category)) return false
  const d = where.transactionDate
  if (d?.gte && r.transactionDate < d.gte) return false
  if (d?.lte && r.transactionDate > d.lte) return false
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: vi.fn(async ({ where }: { where: CogWhere }) => cogRows.filter((r) => matches(r, where))),
      aggregate: vi.fn(async ({ where }: { where: CogWhere }) => {
        const rows = cogRows.filter((r) => matches(r, where))
        const latest = rows.reduce((m, r) => Math.max(m, r.transactionDate.getTime()), -Infinity)
        return {
          _sum: {
            extendedPrice: rows.reduce((s, r) => s + r.extendedPrice, 0),
            quantity: rows.reduce((s, r) => s + r.quantity, 0),
          },
          _max: { transactionDate: Number.isFinite(latest) ? new Date(latest) : null },
        }
      }),
      groupBy: vi.fn(async ({ where }: { where: CogWhere }) =>
        Array.from(new Set(cogRows.filter((r) => matches(r, where)).map((r) => r.category))).map((category) => ({
          category,
          _count: 1,
        })),
      ),
    },
    contractPricing: { findMany: vi.fn(async () => [{ vendorItemNo: "SKU-C" }]) },
    rebate: { findMany: vi.fn(async () => []) },
  },
}))

import { computeThresholdAccrualForTerm } from "@/lib/contracts/recompute/threshold"
import { loadCarveOutSpendExclusion } from "@/lib/contracts/accrual-spend-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"
import {
  loadContractThresholdOpportunities,
  type ThresholdOptimizerContract,
} from "@/lib/rebate-optimizer/threshold-opportunity-loader"

const qualifying = 40_000 + 10_000 + 10_000
const paid = 40_000 + 10_000
const paidUnits = 10 + 2
const carveOutTerm = {
  id: "t-co",
  termName: "Carve-out",
  termType: "carve_out" as const,
  evaluationPeriod: "quarterly",
  effectiveStart: null,
  effectiveEnd: null,
  appliesTo: "all_products",
  categories: [] as string[],
  growthOnly: false,
  spendBaseline: null,
  tiers: [],
}

function thresholdTerm(
  tier2: { rebateValue: number; rebateType: string },
  options: { growth?: boolean; termType?: "market_share" | "compliance_rebate" } = {},
) {
  const growth = options.growth ?? false
  return {
    id: "t-ms",
    termName: options.termType === "compliance_rebate" ? "Compliance" : "Market Share",
    termType: options.termType ?? ("market_share" as const),
    evaluationPeriod: "quarterly",
    effectiveStart: null,
    effectiveEnd: null,
    appliesTo: "all_products",
    categories: [] as string[],
    growthOnly: growth,
    spendBaseline: growth ? 40_000 : null,
    tiers: [
      { tierNumber: 1, spendMin: 30, rebateValue: 0.01, rebateType: "percent_of_spend" },
      { tierNumber: 2, spendMin: 50, ...tier2 },
    ],
  }
}

type Term = ReturnType<typeof thresholdTerm>

function contractWith(term: Term, stored: { complianceRate?: number; currentMarketShare?: number }) {
  return {
    id: "c-ms",
    name: "MS Co",
    facilityId: "fac-1",
    vendorId: "v-ms",
    additionalVendorIds: [],
    effectiveDate: new Date("2026-01-01T00:00:00Z"),
    expirationDate: new Date("2027-12-31T00:00:00Z"),
    complianceRate: stored.complianceRate ?? null,
    currentMarketShare: stored.currentMarketShare ?? null,
    vendor: { name: "Vendor" },
    productCategory: { name: "Spine" },
    contractFacilities: [],
    terms: [term, carveOutTerm],
  } as unknown as ThresholdOptimizerContract
}

async function ledgerQ1(term: Term, metric: "currentMarketShare" | "complianceRate", metricValue: number) {
  const write = await computeThresholdAccrualForTerm({
    contractId: "c-ms",
    facilityId: "fac-1",
    facilityIds: ["fac-1"],
    contractEffectiveDate: new Date("2026-01-01T00:00:00Z"),
    contractExpirationDate: new Date("2027-12-31T00:00:00Z"),
    asOf: new Date("2026-05-15T00:00:00Z"),
    metric,
    metricValue,
    term: {
      ...term,
      vendorId: "v-ms",
      vendorIds: ["v-ms"],
      categoryName: "Spine",
      tiers: term.tiers.map((t) => ({ ...t, tierName: null, spendMax: null })),
    },
    carveOutExclusion: await loadCarveOutSpendExclusion("c-ms", [term, carveOutTerm]),
  })
  const row = write.rows.find((r) => new Date(r.payPeriodStart).toISOString().startsWith("2026-01-01"))
  return row ? Number(row.rebateEarned) : 0
}

async function cardQ1(term: Term, stored: { complianceRate?: number; currentMarketShare?: number }) {
  const [opp] = await loadContractThresholdOpportunities({
    contract: contractWith(term, stored),
    callerFacilityId: "fac-1",
    asOf: new Date("2026-03-31T00:00:00Z"),
    latestFeedDate: new Date("2026-03-30T00:00:00Z"),
    cogCategoryUniverse: facilityCogCategoryUniverse,
  })
  return opp!
}

describe("the threshold card pays what the threshold writer books, through the card's own loader", () => {
  it.each([
    { label: "market-share percent_of_spend", tier2: { rebateValue: 0.05, rebateType: "percent_of_spend" }, growth: false, expected: paid * 0.05 },
    {
      label: "market-share percent_of_spend with a growth baseline",
      tier2: { rebateValue: 0.05, rebateType: "percent_of_spend" },
      growth: true,
      expected: (qualifying - 10_000) * (paid / qualifying) * 0.05,
    },
    { label: "market-share per-unit", tier2: { rebateValue: 12, rebateType: "fixed_rebate_per_unit" }, growth: false, expected: paidUnits * 12 },
    { label: "market-share fixed", tier2: { rebateValue: 5_000, rebateType: "fixed_rebate" }, growth: false, expected: 5_000 },
  ])("$label", async ({ tier2, growth, expected }) => {
    const term = thresholdTerm(tier2, { growth })
    const ledger = await ledgerQ1(term, "currentMarketShare", 60)
    expect(ledger).toBeCloseTo(expected, 2)
    const card = await cardQ1(term, { currentMarketShare: 60 })
    expect(card.currentRebatePerPeriod).toBeCloseTo(ledger, 2)
  })

  it("scopes an all-products term to the contract's product category, as the writer does", async () => {
    const term = thresholdTerm({ rebateValue: 0.05, rebateType: "percent_of_spend" })
    const card = await cardQ1(term, { currentMarketShare: 60 })
    expect(card.currentRebatePerPeriod).toBeCloseTo(paid * 0.05, 2)
    expect(card.currentRebatePerPeriod).not.toBeCloseTo((paid + 20_000) * 0.05, 2)
  })

  it("picks the tier from the open window's own market share, not the stored one", async () => {
    const term = thresholdTerm({ rebateValue: 0.05, rebateType: "percent_of_spend" })
    const ledger = await ledgerQ1(term, "currentMarketShare", 35)
    const card = await cardQ1(term, { currentMarketShare: 35 })
    expect(card.currentMetricValue).toBeCloseTo(60, 9)
    expect(card.currentTierNumber).toBe(2)
    expect(ledger).toBeCloseTo(paid * 0.05, 2)
    expect(card.currentRebatePerPeriod).toBeCloseTo(ledger, 2)
  })

  it("a legacy percent_of_spend compliance tier is a flat raw × 100 on both", async () => {
    const term = thresholdTerm({ rebateValue: 50, rebateType: "percent_of_spend" }, { termType: "compliance_rebate" })
    const ledger = await ledgerQ1(term, "complianceRate", 60)
    expect(ledger).toBe(5_000)
    const card = await cardQ1(term, { complianceRate: 60 })
    expect(card.currentRebatePerPeriod).toBe(ledger)
  })
})
