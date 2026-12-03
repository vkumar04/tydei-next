import { describe, it, expect, vi, beforeEach } from "vitest"

let findManyWhere: unknown = null
let contractOverride: Record<string, unknown> | null = null
const cogFindMany = vi.hoisted(() => vi.fn())

const contractFixture = {
  id: "c-1",
  name: "Arthrex Usage",
  contractNumber: "ARX-001",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: [] as string[],
  effectiveDate: new Date("2026-01-01T00:00:00Z"),
  expirationDate: new Date("2028-12-31T00:00:00Z"),
  totalValue: 1_000_000,
  vendor: { id: "v-1", name: "Arthrex" },
  terms: [] as unknown[],
  periods: [
    {
      id: "p-1",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-01-31T00:00:00Z"),
      totalSpend: 50_000,
      totalVolume: 10,
      rebateEarned: 1_000,
      rebateCollected: 500,
      paymentExpected: 0,
      paymentActual: 0,
      tierAchieved: 1,
    },
  ],
  rebates: [
    {
      payPeriodEnd: new Date("2026-01-31T00:00:00Z"),
      rebateEarned: 1_000,
      collectionDate: new Date("2026-02-15T00:00:00Z"),
      rebateCollected: 500,
    },
  ],
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async ({ where }: { where: unknown }) => {
        findManyWhere = where
        return [contractOverride ? { ...contractFixture, ...contractOverride } : contractFixture]
      }),
    },
    cOGRecord: {
      findMany: cogFindMany,
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    vendor: { id: "v-1", name: "Arthrex" },
    user: { id: "user-test" },
  })),
}))

import { getVendorReportData } from "@/lib/actions/vendor-reports/report-data"

beforeEach(() => {
  vi.clearAllMocks()
  findManyWhere = null
  contractOverride = null
  cogFindMany.mockImplementation(async () => [
    { transactionDate: new Date("2026-01-20T00:00:00Z"), extendedPrice: 42_000 },
  ])
})

const EXPECTED_CONTRACT_KEYS = [
  "id",
  "name",
  "contractNumber",
  "vendor",
  "vendorId",
  "contractType",
  "effectiveDate",
  "expirationDate",
  "totalValue",
  "rebateEarnedCanonical",
  "rebateCollectedCanonical",
  "rebateOutstandingCanonical",
  "marginCanonical",
  "capitalCost",
  "capitalPaidToDate",
  "capitalRemainingBalance",
  "periods",
].sort()

const EXPECTED_PERIOD_KEYS = [
  "id",
  "periodStart",
  "periodEnd",
  "totalSpend",
  "totalVolume",
  "rebateEarned",
  "rebateCollected",
  "paymentExpected",
  "paymentActual",
  "tierAchieved",
].sort()

describe("getVendorReportData", () => {
  it("exports an async function", () => {
    expect(typeof getVendorReportData).toBe("function")
    expect(getVendorReportData.constructor.name).toBe("AsyncFunction")
  })

  it("returns the byte-identical top-level payload shape", async () => {
    const result = await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    expect(Object.keys(result).sort()).toEqual(
      ["facilityName", "contracts", "reportType", "dateFrom", "dateTo"].sort(),
    )
    expect(result.facilityName).toBe("All Facilities")
    expect(result.reportType).toBe("usage")
    expect(result.dateFrom).toBe("2026-01-01")
    expect(result.dateTo).toBe("2026-12-31")
    expect(Array.isArray(result.contracts)).toBe(true)
  })

  it("each contract row carries the exact key set + canonical totals", async () => {
    const result = await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    const row = result.contracts[0]
    expect(Object.keys(row).sort()).toEqual(EXPECTED_CONTRACT_KEYS)
    expect(row.rebateEarnedCanonical).toBe(1_000)
    expect(row.rebateCollectedCanonical).toBe(500)
    expect(row.marginCanonical).toBe(1_000)
    expect(row.vendor).toBe("Arthrex")
    expect(row.vendorId).toBe("v-1")
    expect(typeof row.effectiveDate).toBe("string")
    expect(typeof row.expirationDate).toBe("string")
  })

  it("takes period spend from matched COG, not the stored ContractPeriod rollup", async () => {
    const result = await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    const periods = result.contracts[0].periods
    expect(periods).toHaveLength(12)
    const january = periods[0]
    expect(Object.keys(january).sort()).toEqual(EXPECTED_PERIOD_KEYS)
    expect(january.totalSpend).toBe(42_000)
    expect(january.totalVolume).toBe(10)
    expect(january.rebateEarned).toBe(1_000)
    expect(january.rebateCollected).toBe(500)
  })

  it("a contract with no primary facility reads matched spend from its participating facilities", async () => {
    contractOverride = {
      facilityId: null,
      contractFacilities: [{ facilityId: "fac-3" }, { facilityId: "fac-2" }],
    }
    const result = await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    const periods = result.contracts[0].periods
    expect(periods).toHaveLength(12)
    expect(periods[0].totalSpend).toBe(42_000)
    expect(periods[0].totalVolume).toBe(10)
    const cogWhere = cogFindMany.mock.calls[0][0].where
    expect(cogWhere.facilityId).toEqual({ in: ["fac-2", "fac-3"] })
    expect(cogWhere.contractId).toBe("c-1")
  })

  it("a contract with no facility at all keeps its stored periods", async () => {
    contractOverride = { facilityId: null, contractFacilities: [] }
    const result = await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    expect(cogFindMany).not.toHaveBeenCalled()
    const periods = result.contracts[0].periods
    expect(periods).toHaveLength(1)
    expect(periods[0].totalSpend).toBe(50_000)
  })

  it("scopes contracts to the primary vendor only", async () => {
    await getVendorReportData({
      reportType: "usage",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    const where = findManyWhere as Record<string, unknown>
    expect(where.vendorId).toBe("v-1")
    expect(where.OR).toBeUndefined()
    expect(JSON.stringify(where)).not.toContain("additionalVendorIds")
    expect(where.contractType).toBe("usage")
    expect(where.status).toEqual({ in: ["active", "expiring", "expired"] })
  })

  it("maps grouped reportType to the 'grouped' contractType", async () => {
    await getVendorReportData({
      reportType: "grouped",
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
    })
    const where = findManyWhere as Record<string, unknown>
    expect(where.contractType).toBe("grouped")
  })
})
