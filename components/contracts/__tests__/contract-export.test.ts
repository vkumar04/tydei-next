import { describe, it, expect } from "vitest"
import { buildContractsCSV, type ExportRow } from "@/components/contracts/contract-export"

function row(over: Partial<ExportRow>): ExportRow {
  return {
    name: "Stryker Spine",
    vendorName: "Stryker",
    contractType: "usage",
    status: "active",
    effectiveDate: "2025-01-01",
    expirationDate: "2027-01-01",
    totalValue: 0,
    spend: 0,
    rebateEarned: 0,
    ...over,
  }
}

describe("buildContractsCSV", () => {
  it("emits a header row and one row per contract", () => {
    const csv = buildContractsCSV([
      row({ totalValue: 1_000_000, spend: 600_000, rebateEarned: 30_000 }),
    ])
    const lines = csv.split("\n")
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain("Contract Name")
    expect(lines[1]).toContain("Stryker Spine")
    expect(lines[1]).toContain("Stryker")
    expect(lines[1]).toContain('"1000000.00"')
  })

  it("quotes fields containing commas, quotes, or newlines", () => {
    const csv = buildContractsCSV([
      row({ name: "Acme, Corp.", vendorName: 'O"Brien' }),
    ])
    const dataLine = csv.split("\n")[1]
    expect(dataLine.startsWith('"Acme, Corp."')).toBe(true)
    expect(dataLine).toContain('"O""Brien"')
  })

  it("rounds money to cents instead of printing float noise", () => {
    const csv = buildContractsCSV([
      row({ totalValue: 5093.630000000001, spend: 4552.400000000001, rebateEarned: 0.1 + 0.2 }),
    ])
    const dataLine = csv.split("\n")[1]
    expect(dataLine).toContain('"5093.63"')
    expect(dataLine).toContain('"4552.40"')
    expect(dataLine).toContain('"0.30"')
    expect(dataLine).not.toContain("000000000")
  })

  it("neutralizes a contract name that would run as a spreadsheet formula", () => {
    const csv = buildContractsCSV([row({ name: "=HYPERLINK(\"http://x\")" })])
    const dataLine = csv.split("\n")[1]
    expect(dataLine.startsWith(`"'=HYPERLINK`)).toBe(true)
  })
})
