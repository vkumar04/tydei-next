import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ReportPeriodTable } from "@/components/facility/reports/report-period-table"
import type { ContractPeriodRow } from "@/components/facility/reports/report-columns"

const PERIOD: ContractPeriodRow = {
  id: "p-1",
  periodStart: "2026-07-01T00:00:00.000Z",
  periodEnd: "2026-09-30T00:00:00.000Z",
  totalSpend: 12_345,
  totalVolume: 17,
  rebateEarned: 900,
  rebateCollected: 400,
  paymentExpected: 5_000,
  paymentActual: 4_800,
  tierAchieved: 1,
} as ContractPeriodRow

function headers(reportType: string): string[] {
  const html = renderToStaticMarkup(
    <ReportPeriodTable periods={[PERIOD]} reportType={reportType} />,
  )
  return [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1].trim())
}

function cells(reportType: string): string[] {
  const html = renderToStaticMarkup(
    <ReportPeriodTable periods={[PERIOD]} reportType={reportType} />,
  )
  const body = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"))
  return [...body.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1].trim())
}

describe("report period tables carry no false labels", () => {
  it.each(["capital", "service"])("%s: rebate columns are named as rebates, not balances", (type) => {
    const h = headers(type)
    expect(h).not.toContain("Balance (Expected)")
    expect(h).not.toContain("Balance (Actual)")
    expect(h).toEqual([
      "#",
      "Period",
      "Payment (Expected)",
      "Rebate (Collected on Earned)",
      "Payments (Actual)",
      "Rebate (Earned)",
    ])
    expect(cells(type).slice(2)).toEqual(["$5,000", "$400", "$4,800", "$900"])
  })

  it("tie-in: no target columns that only repeat the actuals", () => {
    const h = headers("tie_in")
    expect(h).not.toContain("Spend Target")
    expect(h).not.toContain("Vol. Target")
    expect(h.slice(2)).toEqual([
      "Spend Actual",
      "Vol. Actual",
      "Rebate Earned",
      "Rebate (Collected on Earned)",
      "Payment Actual",
      "Balance",
    ])
    expect(cells("tie_in").slice(2, 4)).toEqual(["$12,345", "17"])
  })
})
