import { describe, it, expect, vi } from "vitest"

type CogRow = {
  vendorId: string
  contractId: string | null
  matchStatus: string
  extendedPrice: number
  quantity: number
  vendorItemNo: string
  transactionDate: Date
}
type CogWhere = {
  contractId?: string
  matchStatus?: { in: string[] }
  vendorId?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

const q1 = (day: number) => new Date(Date.UTC(2026, 1, day))
const cogRows: CogRow[] = [
  { vendorId: "v-ms", contractId: "c-ms", matchStatus: "on_contract", extendedPrice: 40_000, quantity: 10, vendorItemNo: "SKU-A", transactionDate: q1(3) },
  { vendorId: "v-ms", contractId: "c-ms", matchStatus: "price_variance", extendedPrice: 10_000, quantity: 5, vendorItemNo: "SKU-C", transactionDate: q1(10) },
  { vendorId: "v-ms", contractId: null, matchStatus: "off_contract_item", extendedPrice: 10_000, quantity: 2, vendorItemNo: "SKU-Z", transactionDate: q1(12) },
  { vendorId: "v-other", contractId: null, matchStatus: "off_contract_item", extendedPrice: 40_000, quantity: 8, vendorItemNo: "SKU-Y", transactionDate: q1(14) },
]

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: vi.fn(async ({ where }: { where: CogWhere }) =>
        cogRows.filter((r) => {
          if (where.contractId && r.contractId !== where.contractId) return false
          if (where.matchStatus && !where.matchStatus.in.includes(r.matchStatus)) return false
          if (where.vendorId && !where.vendorId.in.includes(r.vendorId)) return false
          const d = where.transactionDate
          if (d?.gte && r.transactionDate < d.gte) return false
          if (d?.lte && r.transactionDate > d.lte) return false
          return true
        }),
      ),
      groupBy: vi.fn(async () => []),
    },
    rebate: { findMany: vi.fn(async () => []) },
  },
}))

import { computeThresholdAccrualForTerm } from "@/lib/contracts/recompute/threshold"
import { buildThresholdOpportunity } from "@/lib/rebate-optimizer/threshold-opportunities"
import { carveOutSpendExclusionFrom } from "@/lib/contracts/accrual-spend-filter"

const exclusion = carveOutSpendExclusionFrom(
  [{ termType: "carve_out", effectiveStart: null, effectiveEnd: null }],
  ["sku-c"],
)

const qualifying = 40_000 + 10_000
const paid = 40_000
const paidUnits = 10

function marketShareTerm(tier2: { rebateValue: number; rebateType: string }, growth = false) {
  return {
    id: "t-ms",
    termName: "Market Share",
    termType: "market_share",
    evaluationPeriod: "quarterly",
    effectiveStart: null,
    effectiveEnd: null,
    vendorId: "v-ms",
    appliesTo: "all_products",
    categories: [] as string[],
    growthOnly: growth,
    spendBaseline: growth ? 40_000 : null,
    tiers: [
      { tierNumber: 1, tierName: null, spendMin: 30, spendMax: null, rebateValue: 0.01, rebateType: "percent_of_spend" },
      { tierNumber: 2, tierName: null, spendMin: 50, spendMax: null, ...tier2 },
    ],
  }
}

async function ledgerQ1(term: ReturnType<typeof marketShareTerm>, metric: "currentMarketShare" | "complianceRate" = "currentMarketShare", metricValue = 60) {
  const write = await computeThresholdAccrualForTerm({
    contractId: "c-ms",
    facilityId: "fac-1",
    contractEffectiveDate: new Date("2026-01-01T00:00:00Z"),
    contractExpirationDate: new Date("2027-12-31T00:00:00Z"),
    asOf: new Date("2026-05-15T00:00:00Z"),
    metric,
    metricValue,
    term,
    carveOutExclusion: exclusion,
  })
  const row = write.rows.find((r) => new Date(r.payPeriodStart).toISOString().startsWith("2026-01-01"))
  return row ? Number(row.rebateEarned) : 0
}

function cardQ1(term: ReturnType<typeof marketShareTerm>, metricValue = 60) {
  return buildThresholdOpportunity({
    contract: { id: "c-ms", name: "MS Co", vendorName: "Vendor" },
    term,
    metricValue,
    openWindow: {
      qualifying,
      paying: paid,
      quantity: paidUnits,
      coverage: 1,
      latestSpendDate: "2026-02-14T00:00:00.000Z",
      periodStart: "2026-01-01T00:00:00.000Z",
      periodEnd: "2026-03-31T23:59:59.999Z",
    },
    asOf: new Date("2026-03-31T23:59:59.999Z"),
  })!.currentRebatePerPeriod
}

describe("the threshold card pays what the threshold writer books", () => {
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
    const term = marketShareTerm(tier2, growth)
    const ledger = await ledgerQ1(term)
    expect(ledger).toBeCloseTo(expected, 2)
    expect(cardQ1(term)).toBeCloseTo(ledger, 2)
  })

  it("a legacy percent_of_spend compliance tier is a flat raw × 100 on both", async () => {
    const term = {
      ...marketShareTerm({ rebateValue: 50, rebateType: "percent_of_spend" }),
      termType: "compliance_rebate",
      termName: "Compliance",
    }
    const ledger = await ledgerQ1(term, "complianceRate", 60)
    expect(ledger).toBe(5_000)
    expect(cardQ1(term)).toBe(ledger)
  })
})
