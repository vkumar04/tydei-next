import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"

type RebateRow = {
  rebateEarned: number
  rebateCollected: number
  payPeriodStart: Date
  payPeriodEnd: Date
  collectionDate: Date | null
}

const TODAY = new Date("2026-12-01T12:00:00Z")

const OPEN_PERIOD_COLLECTION: RebateRow[] = [
  {
    rebateEarned: 0,
    rebateCollected: 25_000,
    payPeriodStart: new Date("2026-01-01T00:00:00Z"),
    payPeriodEnd: new Date("2026-12-31T23:59:59Z"),
    collectionDate: new Date("2026-11-15T00:00:00Z"),
  },
  {
    rebateEarned: 40_000,
    rebateCollected: 0,
    payPeriodStart: new Date("2026-01-01T00:00:00Z"),
    payPeriodEnd: new Date("2026-12-31T23:59:59Z"),
    collectionDate: null,
  },
]

let rebates: RebateRow[] = []
const autoTableBodies: string[][][] = []

function contractRow() {
  return {
    id: "c-open",
    name: "Open Period Contract",
    contractNumber: null,
    vendorId: "v-1",
    totalValue: 1_000_000,
    facilityId: "fac-1",
    effectiveDate: new Date("2024-01-01T00:00:00Z"),
    expirationDate: new Date("2027-12-31T00:00:00Z"),
    status: "active",
    contractType: "usage",
    createdAt: TODAY,
    updatedAt: TODAY,
    productCategory: null,
    facility: { id: "fac-1", name: "Lighthouse Surgical Center" },
    vendor: { id: "v-1", name: "Vendor", logoUrl: null },
    rebates,
    terms: [],
    periods: [],
    contractFacilities: [],
  }
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => [contractRow()]),
      count: vi.fn(async () => 1),
    },
    contractPeriod: {
      groupBy: vi.fn(async () => []),
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
    },
    cOGRecord: {
      groupBy: vi.fn(async () => []),
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
    },
    rebate: {
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async () =>
        rebates.map((r) => ({
          ...r,
          rebateUnearned: 0,
          contract: { name: "Open Period Contract", vendor: { name: "Vendor" } },
        })),
      ),
    },
    facility: {
      findUniqueOrThrow: vi.fn(async () => ({ name: "Lighthouse Surgical Center" })),
    },
    vendorDivisionMember: { findMany: vi.fn(async () => []) },
    vendorDivision: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
  requireVendor: vi.fn(async () => ({ vendor: { id: "v-1" }, user: { id: "u-1" } })),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "v-1" },
    user: { id: "u-1" },
    divisionIds: undefined,
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

vi.mock("jspdf-autotable", () => ({
  default: vi.fn((_doc: unknown, opts: { body?: string[][] }) => {
    if (opts.body) autoTableBodies.push(opts.body)
  }),
}))

import { getVendorRebateStatement } from "@/lib/actions/vendor-reports"
import { getContracts } from "@/lib/actions/contracts/list"
import { generateRebateReport } from "@/lib/pdf/rebate-report"
import { buildReportDataRows } from "@/lib/reports/report-data-core"
import { buildFinancialCard, type ContractForCompare } from "@/lib/contracts/compare-cards"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { sumLedgerOutstanding } from "@/lib/contracts/transactions-display"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(TODAY)
  rebates = OPEN_PERIOD_COLLECTION
  autoTableBodies.length = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a collection logged on an open period shows $0 outstanding everywhere", () => {
  it("canonical helper and ledger totals", () => {
    expect(sumOutstandingRebates(rebates, TODAY)).toBe(0)
    expect(
      sumLedgerOutstanding(
        rebates.map((r, i) => ({
          id: `r${i}`,
          periodStart: r.payPeriodStart.toISOString(),
          periodEnd: r.payPeriodEnd.toISOString(),
          totalSpend: 0,
          rebateEarned: r.rebateEarned,
          rebateCollected: r.rebateCollected,
          tierAchieved: null,
          collectionDate: r.collectionDate?.toISOString() ?? null,
        })),
        TODAY,
      ),
    ).toBe(0)
  })

  it("vendor rebate statement", async () => {
    const rows = await getVendorRebateStatement("2026-01-01", "2026-12-31")
    expect(rows).toHaveLength(1)
    expect(rows[0]!.outstanding).toBe(0)
  })

  it("contracts list and compare tab", async () => {
    const { contracts } = await getContracts({})
    expect(contracts).toHaveLength(1)
    expect(contracts[0]!.rebateOutstanding).toBe(0)
  })

  it("per-type report aggregate", async () => {
    const [row] = await buildReportDataRows({
      contracts: [
        {
          ...contractRow(),
          vendor: { id: "v-1", name: "Vendor" },
        },
      ],
      windowStart: new Date("2026-01-01T00:00:00Z"),
      windowEnd: new Date("2026-12-31T23:59:59Z"),
      computeSynthetic: async () => null,
      resolveCapital: async () => null,
      now: TODAY,
    })
    expect(row!.rebateOutstandingCanonical).toBe(0)
  })

  it("compare card", () => {
    const contract: ContractForCompare = {
      id: "c-open",
      name: "Open Period Contract",
      vendor: { id: "v-1", name: "Vendor" },
      contractType: "usage",
      status: "active",
      effectiveDate: new Date("2024-01-01T00:00:00Z"),
      expirationDate: new Date("2027-12-31T00:00:00Z"),
      totalValue: 0,
      facilities: [],
      terms: [],
      pricingItems: [],
      metrics: {
        spend: 0,
        rebate: 0,
        rebateCollected: 25_000,
        rebateOutstanding: sumOutstandingRebates(rebates, TODAY),
      },
    }
    expect(buildFinancialCard(contract).outstanding).toBe(0)
  })

  it("rebate PDF overview", async () => {
    await generateRebateReport("fac-1", { from: "2026-01-01", to: "2026-12-31" })
    const overview = autoTableBodies[0]!
    const outstandingRow = overview.find((r) => r[0]!.startsWith("Outstanding"))
    expect(outstandingRow).toBeDefined()
    expect(outstandingRow![1]).toMatch(/^\$0(\.00)?$/)
  })
})

describe("a credit never prints as a raw negative in the PDFs", () => {
  it("rebate PDF overview labels a credit", async () => {
    rebates = [
      {
        rebateEarned: 1_000,
        rebateCollected: 0,
        payPeriodStart: new Date("2025-01-01T00:00:00Z"),
        payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
        collectionDate: null,
      },
      {
        rebateEarned: 0,
        rebateCollected: 1_500,
        payPeriodStart: new Date("2025-01-01T00:00:00Z"),
        payPeriodEnd: new Date("2025-12-31T00:00:00Z"),
        collectionDate: new Date("2026-02-01T00:00:00Z"),
      },
    ]
    await generateRebateReport("fac-1", { from: "2025-01-01", to: "2025-12-31" })
    const overview = autoTableBodies[0]!
    const creditRow = overview.find((r) => r[0] === "Credit (overpaid)")
    expect(creditRow).toBeDefined()
    expect(creditRow![1]).not.toContain("-")
    expect(creditRow![1]).toContain("500")
  })
})
