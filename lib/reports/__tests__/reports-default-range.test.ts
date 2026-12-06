import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  REPORTS_DEFAULT_RANGE_MONTHS,
  reportCurrentQuarterRange,
  reportMonthsRange,
  reportYearToDateRange,
} from "@/lib/reports/date-presets"

const src = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

describe("Reports open on the last 3 months (r5-reports-default-range)", () => {
  it("runs from the same day three months back to today in local time (pre-Dec-1 rolling)", () => {
    expect(REPORTS_DEFAULT_RANGE_MONTHS).toBe(3)
    expect(reportMonthsRange(REPORTS_DEFAULT_RANGE_MONTHS, new Date(2026, 11, 4, 15, 0))).toEqual({
      from: "2026-09-04",
      to: "2026-12-04",
    })
  })

  it("keeps 12M distinct from year to date", () => {
    const now = new Date(2026, 11, 5, 9, 0)
    expect(reportMonthsRange(12, now)).toEqual({ from: "2025-12-05", to: "2026-12-05" })
    expect(reportYearToDateRange(now)).toEqual({ from: "2026-01-01", to: "2026-12-05" })
    expect(reportMonthsRange(1, now)).toEqual({ from: "2026-11-05", to: "2026-12-05" })
    expect(reportMonthsRange(6, now)).toEqual({ from: "2026-06-05", to: "2026-12-05" })
  })

  it("rolls over a short month the way pre-Dec-1 setMonth did", () => {
    expect(reportMonthsRange(3, new Date(2026, 4, 31, 12, 0))).toEqual({
      from: "2026-03-03",
      to: "2026-05-31",
    })
  })

  it("uses the same rolling rule as the vendor portal (facility in local time, vendor in UTC)", () => {
    const facility = src("lib/reports/date-presets.ts")
    expect(facility).toContain("from.setMonth(from.getMonth() - span)")
    const vendor = src("components/vendor/reports/vendor-reports-queries.ts")
    expect(vendor).toContain("return vendorReportsRangeMonthsBack(3)")
  })

  it("is the one page-wide default every tab reads; the rebate PDF defaults to the current quarter", () => {
    const client = src("components/facility/reports/reports-client.tsx")
    expect(client).toContain("return reportMonthsRange(REPORTS_DEFAULT_RANGE_MONTHS)")
    expect(client).not.toContain("return reportYearToDateRange()")
    const pdf = src("app/api/reports/pdf/route.ts")
    expect(pdf).toContain("dateRange ?? reportCurrentQuarterRange()")
    expect(reportCurrentQuarterRange(new Date(2026, 10, 15, 12, 0))).toEqual({
      from: "2026-10-01",
      to: "2026-12-31",
    })
    expect(reportCurrentQuarterRange(new Date(2026, 0, 1, 0, 30))).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
    })
  })
})
