import { describe, it, expect } from "vitest"
import {
  parseCPTRatesFromText,
  payorTermStatusInitial,
  payorTermStatusPayload,
  payorContractStatusLabel,
  payorTermStatusProblem,
} from "@/components/facility/case-costing/payor-contracts-manager"

describe("parseCPTRatesFromText", () => {
  it("parses comma-separated code, description, rate lines", () => {
    expect(parseCPTRatesFromText("99213, Office Visit, 150.00")).toEqual([
      { cptCode: "99213", description: "Office Visit", rate: 150 },
    ])
  })

  it("parses pipe-separated lines and dollar-prefixed rates", () => {
    expect(parseCPTRatesFromText("27447 | Total Knee | $15,000.00")).toEqual([
      { cptCode: "27447", description: "Total Knee", rate: 15000 },
    ])
  })

  it("parses code-plus-rate lines with no description", () => {
    expect(parseCPTRatesFromText("99214 $200.50")).toEqual([
      { cptCode: "99214", description: "", rate: 200.5 },
    ])
  })

  it("parses multiple lines and skips blanks and junk", () => {
    const text = [
      "99213, Office Visit, 150.00",
      "",
      "not a rate line",
      "27447 | Total Knee | 15000",
    ].join("\n")
    const rates = parseCPTRatesFromText(text)
    expect(rates).toHaveLength(2)
    expect(rates.map((r) => r.cptCode)).toEqual(["99213", "27447"])
  })

  it("returns empty for empty input", () => {
    expect(parseCPTRatesFromText("")).toEqual([])
  })
})

describe("payor contract term and status edit", () => {
  const initial = payorTermStatusInitial({
    effectiveDate: "2025-01-01T00:00:00.000Z",
    expirationDate: "2025-12-31T00:00:00.000Z",
    storedStatus: "active",
  })

  it("starts from the stored status and calendar dates", () => {
    expect(initial).toEqual({
      effectiveDate: "2025-01-01",
      expirationDate: "2025-12-31",
      status: "active",
    })
  })

  it("sends only the fields that changed, so an unchanged save writes nothing", () => {
    expect(payorTermStatusPayload(initial, initial)).toEqual({})
    expect(payorTermStatusPayload(initial, { ...initial, expirationDate: "2025-06-30" })).toEqual({
      expirationDate: "2025-06-30",
    })
    expect(payorTermStatusPayload(initial, { ...initial, status: "draft" })).toEqual({
      status: "draft",
    })
  })

  it("refuses an expiration before the effective date or a blank date", () => {
    expect(payorTermStatusProblem(initial)).toBeNull()
    expect(payorTermStatusProblem({ ...initial, expirationDate: "2024-12-31" })).toMatch(
      /before the effective date/,
    )
    expect(payorTermStatusProblem({ ...initial, effectiveDate: "" })).toMatch(/both/)
  })
})

describe("payorContractStatusLabel", () => {
  it("names each status and whether it prices cases", () => {
    expect(payorContractStatusLabel("active")).toBe("Active (prices cases)")
    expect(payorContractStatusLabel("draft")).toBe("Draft (does not price cases)")
    expect(payorContractStatusLabel("under_review")).toBe("Under review")
  })
})
