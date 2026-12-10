import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { plusSign } from "@/lib/pdf/opportunity-report"
import { formatPdfDollars, formatPdfPercent } from "@/lib/reports/export-formatters"

describe("vendor PDF number formats", () => {
  it("prints dollars and percents with their units", () => {
    expect(formatPdfDollars(14501.53)).toBe("$14,501.53")
    expect(formatPdfDollars(-20)).toBe("-$20.00")
    expect(formatPdfPercent(74.31)).toBe("74.3%")
    expect(formatPdfDollars(Number.NaN)).toBe("")
  })

  it("puts a plus only on a gain", () => {
    expect([59, 0, -59].map(plusSign)).toEqual(["+", "", ""])
  })

  it.each(["app/api/reports/pdf/route.ts", "lib/pdf/opportunity-report.ts"])(
    "keeps arrows out of %s, which the PDF font cannot draw",
    (file) => {
      expect(readFileSync(join(process.cwd(), file), "utf8")).not.toMatch(/[\u2190-\u21ff]/)
    },
  )
})
