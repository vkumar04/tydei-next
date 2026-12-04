import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { listPriceSumHint, sumListPrices } from "@/lib/contracts/list-price-sum"

const src = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

describe("Contract Total is never pre-filled from a price list (x-contract-total-prefill)", () => {
  it("sums list prices only for a hint labelled as not a contract value", () => {
    const items = Array.from({ length: 500 }, () => ({ unitPrice: 1_000 }))
    expect(sumListPrices(items)).toBe(500_000)
    expect(listPriceSumHint(500_000)).toBe(
      "Sum of list prices - not a contract value: $500,000.00",
    )
    expect(listPriceSumHint(0)).toBeNull()
    expect(sumListPrices([{ unitPrice: null }, { unitPrice: -5 }, { unitPrice: 12.5 }])).toBe(12.5)
  })

  it("the vendor submission form does not write the price-list sum into Contract Total", () => {
    const vendor = src("components/vendor/contracts/vendor-contract-submission.tsx")
    expect(vendor).not.toContain("setContractTotal(total.toFixed(2))")
    expect(vendor).toContain("listPriceHint={listPriceSumHint(sumListPrices(pricingItems))}")
  })

  it("the facility new-contract form does not write a price-file total into Contract Total", () => {
    const facility = src("components/contracts/new-contract-client.tsx")
    expect(facility).not.toContain("computePricingVsCOG")
    expect(facility).not.toMatch(/form\.setValue\("totalValue", roundToCents\(cogTotal\)\)/)
    expect(facility).toContain("listPriceHint={listPriceSumHint(sumListPrices(pricingItems))}")
  })
})
