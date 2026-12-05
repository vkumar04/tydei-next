import { describe, it, expect } from "vitest"
import {
  MAX_CPT_RATE_ROWS,
  normalizeCptCode,
  parseCptRateAmount,
  parseCptRateDate,
  parseCptRateMatrix,
} from "@/lib/case-costing/cpt-rate-file"

describe("parseCptRateMatrix", () => {
  it("reads CPT, rate, description and effective date columns by alias", () => {
    const parsed = parseCptRateMatrix([
      ["CPT Code", "Description", "Rate", "Effective Date"],
      ["29881", "Knee scope", "$1,250.50", "01/15/2026"],
      ["27447", "Total knee", "18000", ""],
    ])
    expect(parsed.columns).toEqual({
      cptCode: "CPT Code",
      rate: "Rate",
      description: "Description",
      effectiveDate: "Effective Date",
    })
    expect(parsed.rates).toEqual([
      { cptCode: "29881", rate: 1250.5, description: "Knee scope", effectiveDate: "2026-01-15" },
      { cptCode: "27447", rate: 18000, description: "Total knee" },
    ])
    expect(parsed.skippedCount).toBe(0)
  })

  it("finds the header below a title block and accepts HCPCS / allowed-amount names", () => {
    const parsed = parseCptRateMatrix([
      ["Acme Health 2026 fee schedule"],
      [""],
      ["HCPCS", "Allowed Amount"],
      ["G0105", "310"],
    ])
    expect(parsed.columns.cptCode).toBe("HCPCS")
    expect(parsed.columns.rate).toBe("Allowed Amount")
    expect(parsed.rates).toEqual([{ cptCode: "G0105", rate: 310 }])
  })

  it("skips bad rows with a line number and reason, and keeps the good ones", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Rate", "Effective"],
      ["", "100", ""],
      ["29881", "15%", ""],
      ["29882", "n/a", ""],
      ["29883", "-5", ""],
      ["29884", "200", "not a date"],
      ["29885", "300", "2026-02-30"],
      ["29886", "400", "2026-03-01"],
    ])
    expect(parsed.rates).toEqual([{ cptCode: "29886", rate: 400, effectiveDate: "2026-03-01" }])
    expect(parsed.skippedCount).toBe(6)
    expect(parsed.skipped.map((s) => s.line)).toEqual([2, 3, 4, 5, 6, 7])
    expect(parsed.skipped[0]?.reason).toMatch(/No CPT code/)
    expect(parsed.skipped[1]?.reason).toMatch(/Rate/)
    expect(parsed.skipped[4]?.reason).toMatch(/Effective date/)
  })

  it("counts rows that repeat a CPT code and effective date", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Rate"],
      ["29881", "100"],
      ["29881", "120"],
      ["29882", "100"],
    ])
    expect(parsed.duplicateKeysInFile).toBe(1)
    expect(parsed.rates).toHaveLength(3)
  })

  it("refuses a file without a CPT column or a rate column", () => {
    expect(() => parseCptRateMatrix([["Item", "Price"], ["A", "1"]])).toThrow(/CPT code column/)
    expect(() => parseCptRateMatrix([["CPT", "Description"], ["29881", "x"]])).toThrow(/rate column/)
  })

  it("refuses more than the row cap", () => {
    const rows = Array.from({ length: MAX_CPT_RATE_ROWS + 1 }, (_, i) => [String(10000 + i), "1"])
    expect(() => parseCptRateMatrix([["CPT", "Rate"], ...rows])).toThrow(/at most/)
  })

  it("does not take the CPT column as the rate column", () => {
    const parsed = parseCptRateMatrix([
      ["Code", "Amount"],
      ["99213", "95"],
    ])
    expect(parsed.columns).toMatchObject({ cptCode: "Code", rate: "Amount" })
  })
})

describe("European decimals, CPT shape and footers", () => {
  it("skips decimal-comma and odd-grouping rates with a reason instead of misreading them", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Rate"],
      ["29881", "1.234,56"],
      ["29882", "1234,5"],
      ["29883", "12,34,567"],
      ["29884", "1,234.56"],
      ["29885", "1234.56"],
    ])
    expect(parsed.rates).toEqual([
      { cptCode: "29884", rate: 1234.56 },
      { cptCode: "29885", rate: 1234.56 },
    ])
    expect(parsed.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/decimal comma/),
      expect.stringMatching(/decimal comma/),
      expect.stringMatching(/grouping/),
    ])
  })

  it("skips formulas, totals and footers that are not CPT/HCPCS codes", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Rate"],
      ["29881", "100"],
      ["=1+1", "2"],
      ["Total", "100"],
      ["Rates effective through 2027", "1"],
      ["G0105-59", "50"],
      ["0001U", "75"],
    ])
    expect(parsed.rates.map((r) => r.cptCode)).toEqual(["29881", "G0105-59", "0001U"])
    expect(parsed.skippedCount).toBe(3)
    expect(parsed.skipped.every((s) => /Not a CPT\/HCPCS code/.test(s.reason))).toBe(true)
  })

  it("restores leading zeros lost by a numeric spreadsheet cell", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Rate"],
      ["100", "450"],
    ])
    expect(parsed.rates).toEqual([{ cptCode: "00100", rate: 450 }])
    expect(normalizeCptCode("29881")).toBe("29881")
    expect(normalizeCptCode("g0105")).toBe("G0105")
    expect(normalizeCptCode("123456")).toBeNull()
  })

  it("flattens a multi-line description", () => {
    const parsed = parseCptRateMatrix([
      ["CPT", "Description", "Rate"],
      ["29881", "Knee\nscope", "100"],
    ])
    expect(parsed.rates[0]?.description).toBe("Knee scope")
  })
})

describe("parseCptRateAmount", () => {
  it("accepts plain and formatted dollar amounts only", () => {
    expect(parseCptRateAmount("1,200.00")).toBe(1200)
    expect(parseCptRateAmount("$ 95")).toBe(95)
    expect(parseCptRateAmount(".5")).toBe(0.5)
    expect(parseCptRateAmount("(100)")).toBeNull()
    expect(parseCptRateAmount("12%")).toBeNull()
    expect(parseCptRateAmount("1e5")).toBeNull()
    expect(parseCptRateAmount("")).toBeNull()
    expect(parseCptRateAmount("2000000")).toBeNull()
    expect(parseCptRateAmount("1.234,56")).toBeNull()
    expect(parseCptRateAmount("12,5")).toBeNull()
    expect(parseCptRateAmount("1,2345")).toBeNull()
  })
})

describe("parseCptRateDate", () => {
  it("normalizes ISO, US and Excel serial dates to YYYY-MM-DD", () => {
    expect(parseCptRateDate("2026-01-05")).toBe("2026-01-05")
    expect(parseCptRateDate("2026-01-05T00:00:00.000Z")).toBe("2026-01-05")
    expect(parseCptRateDate("1/5/2026")).toBe("2026-01-05")
    expect(parseCptRateDate("46027")).toBe("2026-01-05")
    expect(parseCptRateDate("13/01/2026")).toBeNull()
    expect(parseCptRateDate("soon")).toBeNull()
  })
})
