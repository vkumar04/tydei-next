import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  REPORTS_DEFAULT_RANGE_MONTHS,
  reportCurrentQuarterRange,
  reportMonthsRange,
} from "@/lib/reports/date-presets"

const src = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

describe("Reports open on the last 3 months (r5-reports-default-range)", () => {
  it("runs from the 1st of the month two months back to today in local time", () => {
    expect(REPORTS_DEFAULT_RANGE_MONTHS).toBe(3)
    expect(reportMonthsRange(REPORTS_DEFAULT_RANGE_MONTHS, new Date(2026, 11, 4, 15, 0))).toEqual({
      from: "2026-10-01",
      to: "2026-12-04",
    })
  })

  it("is the one page-wide default every tab reads; the rebate PDF defaults to the current quarter", () => {
    const client = src("components/facility/reports/reports-client.tsx")
    expect(client).toContain("return reportMonthsRange(REPORTS_DEFAULT_RANGE_MONTHS)")
    expect(client).not.toContain("return reportYearToDateRange()")
    const pdf = src("app/api/reports/pdf/route.ts")
    expect(pdf).toContain("dateRange ?? reportCurrentQuarterRange()")
    const q = reportCurrentQuarterRange(new Date(2026, 10, 15, 12, 0))
    expect(q.from.slice(0, 7)).toMatch(/^2026-(09|10)$/)
    expect(q.to.slice(0, 7)).toBe("2026-12")
  })
})
