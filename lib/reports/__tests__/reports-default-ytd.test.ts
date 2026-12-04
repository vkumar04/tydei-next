import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { reportYearToDateRange } from "@/lib/reports/date-presets"

const src = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

describe("Reports open on year to date (x-reports-default-ytd)", () => {
  it("runs from Jan 1 to today in local time", () => {
    expect(reportYearToDateRange(new Date(2026, 11, 4, 15, 0))).toEqual({
      from: "2026-01-01",
      to: "2026-12-04",
    })
    expect(reportYearToDateRange(new Date(2027, 0, 1, 9, 0))).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    })
  })

  it("is the one page-wide default every tab reads, and the PDF default", () => {
    const client = src("components/facility/reports/reports-client.tsx")
    expect(client).toContain("return reportYearToDateRange()")
    expect(client).not.toContain("reportMonthsRange(3)")
    expect(src("components/facility/reports/reports-control-bar.tsx")).toContain(
      '{ label: "YTD", range: reportYearToDateRange() }',
    )
    const pdf = src("app/api/reports/pdf/route.ts")
    expect(pdf).toContain("dateRange ?? reportYearToDateRange()")
    expect(pdf).not.toContain("getDefaultDateRange")
  })
})
