import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  carveOutSpendExclusionFrom,
  isCarvedOutSpendRow,
} from "@/lib/contracts/accrual-spend-filter"
import { forecastCarveOutRate } from "@/lib/contracts/rebate-forecast-data"

const start = new Date("2025-01-01T00:00:00Z")
const end = new Date("2025-12-31T00:00:00Z")

const pricingItems = [
  { vendorItemNo: "SKU-1", carveOutPercent: 0.1 },
  { vendorItemNo: "sku-2", carveOutPercent: 0.1 },
  { vendorItemNo: "SKU-3", carveOutPercent: null },
]

const basisRows = [
  { vendorItemNo: "SKU-1", extendedPrice: 1000, transactionDate: new Date("2025-03-01T00:00:00Z") },
  { vendorItemNo: "SKU-2", extendedPrice: 500, transactionDate: new Date("2025-06-01T00:00:00Z") },
  { vendorItemNo: "SKU-3", extendedPrice: 2500, transactionDate: new Date("2025-06-01T00:00:00Z") },
  { vendorItemNo: "SKU-1", extendedPrice: 1000, transactionDate: new Date("2026-02-01T00:00:00Z") },
]

const spendTerm = { termType: "spend_rebate", effectiveStart: start, effectiveEnd: end }
const carveOutTerm = { termType: "carve_out", effectiveStart: start, effectiveEnd: end }

describe("forecast carve-out gate matches the accrual engine", () => {
  it("forecasts no carve-out when the contract has no carve-out term, as the engine carves nothing", () => {
    const terms = [spendTerm]
    const exclusion = carveOutSpendExclusionFrom(
      terms,
      pricingItems.filter((p) => p.carveOutPercent != null).map((p) => p.vendorItemNo),
    )
    expect(exclusion).toBeNull()
    expect(basisRows.some((r) => isCarvedOutSpendRow(r, exclusion))).toBe(false)
    expect(forecastCarveOutRate({ terms, pricingItems, basisRows })).toBe(0)
  })

  it("forecasts no carve-out when a carve-out term exists but no pricing row carries a rate", () => {
    expect(
      forecastCarveOutRate({
        terms: [spendTerm, carveOutTerm],
        pricingItems: pricingItems.map((p) => ({ ...p, carveOutPercent: null })),
        basisRows,
      }),
    ).toBe(0)
  })

  it("counts exactly the rows the engine treats as carved", () => {
    const terms = [spendTerm, carveOutTerm]
    const exclusion = carveOutSpendExclusionFrom(terms, ["SKU-1", "sku-2"])
    const carvedSpend = basisRows
      .filter((r) => isCarvedOutSpendRow(r, exclusion))
      .reduce((s, r) => s + r.extendedPrice, 0)
    const totalSpend = basisRows.reduce((s, r) => s + r.extendedPrice, 0)

    expect(carvedSpend).toBe(1500)
    expect(forecastCarveOutRate({ terms, pricingItems, basisRows })).toBeCloseTo(
      (carvedSpend * 0.1) / totalSpend,
      10,
    )
  })

  it("leaves out carved SKUs bought outside the carve-out term's dates", () => {
    const terms = [spendTerm, carveOutTerm]
    const inWindowOnly = basisRows.slice(0, 3)
    const rateAll = forecastCarveOutRate({ terms, pricingItems, basisRows })
    const rateInWindow = forecastCarveOutRate({ terms, pricingItems, basisRows: inWindowOnly })
    expect(rateAll * 5000).toBeCloseTo(rateInWindow * 4000, 8)
  })

  it("is the only carve-out read in the forecast loader", () => {
    const src = readFileSync(
      join(import.meta.dirname, "..", "..", "rebate-forecast-data.ts"),
      "utf8",
    )
    expect(src).toContain("carveOutSpendExclusionFrom")
    expect(src).toContain("isCarvedOutSpendRow")
    expect(src).not.toContain("rateBySku.get(normalizeSku(r.vendorItemNo))\n      if (rate !== undefined)")
  })
})
