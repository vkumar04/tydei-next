import { describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

vi.mock("@/lib/actions/reports/by-rebate-type", () => ({
  getRebateBreakdownByType: vi.fn(),
}))
vi.mock("@/lib/actions/analytics/vendor-customer-concentration", () => ({
  getVendorCustomerConcentration: vi.fn(),
}))
vi.mock("@/lib/actions/analytics/vendor-tie-in-memberships", () => ({
  getVendorTieInBundleMemberships: vi.fn(),
}))

import { ReportsByRebateTypeTab } from "@/components/facility/reports/reports-by-rebate-type-tab"
import { VendorCustomerConcentrationCard } from "@/components/vendor/performance/vendor-customer-concentration-card"
import { vendorPerformanceQueries } from "@/components/vendor/performance/performance-queries"
import { queryKeys } from "@/lib/query-keys"

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'")
}

function withData(key: readonly unknown[], data: unknown, node: React.ReactNode): string {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  qc.setQueryData(key, data)
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{node}</QueryClientProvider>)
}

describe("display copy (qa display fixes)", () => {
  it("By Rebate Type separates the term label from its badge", () => {
    const html = withData(
      queryKeys.reports.byRebateType("all"),
      [
        {
          termType: "spend_rebate",
          earned: 1000,
          collected: 500,
          rowCount: 2,
          contractCount: 1,
          inferred: true,
        },
      ],
      <ReportsByRebateTypeTab />,
    )
    const text = textOf(html)
    expect(text).toContain("Spend Rebate Type inferred")
    expect(text).not.toMatch(/Rebatetype/)
  })

  it("the vendor concentration card pluralizes facilities", () => {
    const html = withData(
      vendorPerformanceQueries.customerConcentration().queryKey,
      {
        hhi: 4200,
        level: "high",
        facilityCount: 3,
        trailingDays: 365,
        topVendorSharePct: 60,
        top3SharePct: 100,
        topFacilities: [],
      },
      <VendorCustomerConcentrationCard />,
    )
    const text = textOf(html)
    expect(text).toContain("Across 3 facilities")
    expect(text).not.toContain("facilitys")
  })

  it("user copy never names an internal helper or model", () => {
    const sources = [
      "app/dashboard/case-costing/reports/reports-client.tsx",
      "components/vendor/performance/performance-categories-tab.tsx",
    ].map((p) => readFileSync(join(process.cwd(), p), "utf8"))
    for (const src of sources) {
      expect(src).not.toContain("allocateRebatesToProcedures")
      expect(src).not.toContain("cOGRecord")
    }
  })
})
