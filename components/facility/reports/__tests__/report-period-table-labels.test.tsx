import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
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
}

function render(): string {
  return renderToStaticMarkup(<ReportPeriodTable periods={[PERIOD]} />)
}

function headers(): string[] {
  return [...render().matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1].trim())
}

function cells(): string[] {
  const html = render()
  const body = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"))
  return [...body.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1].trim())
}

describe("report period tables print only columns with real data (x-report-dead-columns)", () => {
  it("has no Volume, Payment or Balance columns, for every contract type", () => {
    const h = headers()
    expect(h).toEqual(["#", "Period", "Spend", "Rebate Earned", "Rebate Collected (on Earned)"])
    for (const dead of ["Volume", "Vol. Actual", "Payment", "Balance"]) {
      expect(h.some((x) => x.includes(dead))).toBe(false)
    }
    expect(cells().slice(2)).toEqual(["$12,345", "$900", "$400"])
  })

  it("the per-type summary drops Volume, payment, variance and running balance", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/reports/reports-per-type-tab.tsx"),
      "utf8",
    )
    for (const dead of ["Volume", "Payment Expected", "Payment Actual", "Variance", "Balance</th>"]) {
      expect(src).not.toContain(dead)
    }
    expect(src).toContain("Earned in Range")
    expect(src).toContain("Collected on Those Rebates")
  })
})
