import { describe, it, expect, vi } from "vitest"
import { sumEarnedRebatesInWindow } from "@/lib/contracts/rebate-earned-filter"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const REBATES = [
  { payPeriodEnd: d("2026-01-31"), rebateEarned: 1_200, collectionDate: d("2026-02-10"), rebateCollected: 1_200 },
  { payPeriodEnd: d("2026-02-28"), rebateEarned: 800, collectionDate: null, rebateCollected: 0 },
  { payPeriodEnd: d("2025-06-30"), rebateEarned: 5_000, collectionDate: d("2025-08-01"), rebateCollected: 5_000 },
]

const CONTRACT = {
  id: "c-1",
  name: "Arthrex Usage",
  contractNumber: "ARX-001",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: [] as string[],
  effectiveDate: d("2025-01-01"),
  expirationDate: d("2028-12-31"),
  totalValue: 1_000_000,
  vendor: { id: "v-1", name: "Arthrex" },
  facility: { name: "Lighthouse Surgical Center" },
  terms: [] as unknown[],
  periods: [
    { id: "p-1", periodStart: d("2026-01-01"), periodEnd: d("2026-01-31"), totalSpend: 50_000, totalVolume: 10, rebateEarned: 9_999, rebateCollected: 9_999, paymentExpected: 0, paymentActual: 0, tierAchieved: 1 },
    { id: "p-2", periodStart: d("2026-02-01"), periodEnd: d("2026-02-28"), totalSpend: 60_000, totalVolume: 12, rebateEarned: 9_999, rebateCollected: 0, paymentExpected: 0, paymentActual: 0, tierAchieved: 1 },
  ],
  rebates: REBATES,
}

vi.mock("@/lib/db", () => ({
  prisma: { contract: { findMany: vi.fn(async () => [CONTRACT]) } },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1", name: "Lighthouse Surgical Center" }, user: { id: "u-f" } })),
  requireVendor: vi.fn(async () => ({ vendor: { id: "v-1", name: "Arthrex" }, user: { id: "u-v" } })),
}))
vi.mock("@/lib/contracts/cog-category-universe", () => ({
  facilityCogCategoryUniverse: vi.fn(async () => []),
}))
vi.mock("@/lib/contracts/synthetic-periods", () => ({
  computeSyntheticContractPeriods: vi.fn(async () => []),
}))
vi.mock("@/lib/actions/contracts/tie-in", () => ({
  getContractCapitalSchedule: vi.fn(),
}))

import { getReportData, exportReportCSV } from "@/lib/actions/reports"
import { getVendorReportData } from "@/lib/actions/vendor-reports/report-data"

const INPUT = { reportType: "usage" as const, dateFrom: "2026-01-01", dateTo: "2026-02-28" }

describe("report data facility vs vendor parity", () => {
  it("both portals return identical Rebate-derived period rows and canonical totals", async () => {
    const facility = await getReportData(INPUT)
    const vendor = await getVendorReportData(INPUT)

    expect(vendor.contracts).toEqual(facility.contracts)
    const [row] = facility.contracts
    expect(row.periods.map((p) => p.rebateEarned)).toEqual([1_200, 800])
    expect(row.periods.map((p) => p.rebateCollected)).toEqual([1_200, 0])
    expect(row.periods.reduce((s, p) => s + p.rebateEarned, 0)).toBe(
      sumEarnedRebatesInWindow(REBATES, d("2026-01-01"), d("2026-02-28")),
    )
    expect(row.rebateEarnedCanonical).toBe(2_000)
    expect(row.rebateCollectedCanonical).toBe(1_200)
  })

  it("CSV period rows use the bucketed values and end with a totals row that sums the period rows", async () => {
    const csv = await exportReportCSV(INPUT)
    const lines = csv.split("\n")
    expect(lines).toHaveLength(4)
    expect(lines[1]).toBe("Arthrex Usage,Arthrex,2026-01-01,2026-01-31,50000,10,1200,1200,0,0,1")
    expect(lines[2]).toBe("Arthrex Usage,Arthrex,2026-02-01,2026-02-28,60000,12,800,0,0,0,1")
    expect(lines[3]).toBe("Arthrex Usage,Arthrex,Total (selected range),,110000,22,2000,1200,0,0,")
  })
})
