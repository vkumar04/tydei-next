import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToString } from "react-dom/server"

const m = vi.hoisted(() => ({
  queryFns: [] as Array<() => unknown>,
  getReportData: vi.fn(async () => ({ contracts: [] })),
  getVendorReportData: vi.fn(async () => ({ contracts: [] })),
}))

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryFn: () => unknown }) => {
    m.queryFns.push(opts.queryFn)
    return { data: undefined, isLoading: true }
  },
}))
vi.mock("@/lib/actions/reports", () => ({ getReportData: m.getReportData }))
vi.mock("@/lib/actions/vendor-reports/report-data", () => ({
  getVendorReportData: m.getVendorReportData,
}))

import { ReportsPerTypeTab } from "@/components/facility/reports/reports-per-type-tab"
import { VendorReportsPerTypeTab } from "@/components/vendor/reports/hub/vendor-reports-per-type-tab"
import { tabToPdfReportType } from "@/components/shared/reports/report-pdf-button"
import {
  REPORT_CONTRACT_TYPES,
  reportContractWhere,
} from "@/lib/reports/report-contract-scope"

const range = { from: "2026-01-01", to: "2026-03-31" }

beforeEach(() => {
  vi.clearAllMocks()
  m.queryFns.length = 0
})

describe("Reports Pricing tab", () => {
  it("is a report contract type scoped to pricing_only contracts", () => {
    expect(REPORT_CONTRACT_TYPES).toContain("pricing_only")
    expect(reportContractWhere("fac-1", "pricing_only")).toMatchObject({
      facilityId: "fac-1",
      contractType: "pricing_only",
    })
  })

  it("downloads the pricing-only PDF, and usage stays usage", () => {
    expect(tabToPdfReportType("pricing")).toBe("pricing_only")
    expect(tabToPdfReportType("usage")).toBe("usage")
  })

  it("facility tab asks the server for pricing_only contracts", async () => {
    renderToString(
      <ReportsPerTypeTab tab="pricing" facilityId="fac-1" dateRange={range} selectedContract={null} />,
    )
    await m.queryFns[0]!()
    expect(m.getReportData).toHaveBeenCalledWith(
      expect.objectContaining({ reportType: "pricing_only" }),
    )
  })

  it("vendor tab asks the server for pricing_only contracts", async () => {
    renderToString(
      <VendorReportsPerTypeTab tab="pricing" vendorId="v-1" facilityId="all" dateRange={range} selectedContract={null} />,
    )
    await m.queryFns[0]!()
    expect(m.getVendorReportData).toHaveBeenCalledWith(
      expect.objectContaining({ reportType: "pricing_only" }),
    )
  })
})
