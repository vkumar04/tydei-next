import { describe, expect, it } from "vitest"
import {
  INDUSTRY_AVERAGE_SHARE_PCT,
  NO_PURCHASE_DATA_LABEL,
  VENDOR_CATEGORY_SHARE_LABEL,
  vendorDashboardSalesStat,
  vendorDashboardSalesSublabel,
} from "@/lib/vendor/market-share-labels"
import { marketShareCategoryRows } from "@/lib/vendor/market-share-rows"
import {
  contractValueShareLabel,
  effectiveRateLabel,
} from "@/lib/vendor/contract-header-labels"

describe("vendor market share labels", () => {
  it("names the one share figure 'share in your categories'", () => {
    expect(VENDOR_CATEGORY_SHARE_LABEL).toBe("Share in your categories")
  })

  it("puts lifetime sales and the category share in the dashboard sales sublabel", () => {
    const text = vendorDashboardSalesSublabel(12_500_000, 23.456)
    expect(text).toMatch(/^lifetime /)
    expect(text).toContain("23.5% share in your categories (all time)")
    expect(text).not.toMatch(/market share/)
  })
})

describe("vendorDashboardSalesStat", () => {
  it("restores the pre-Dec-1 'Sales (Trailing 12 Mo)' label when the vendor has purchase rows", () => {
    expect(
      vendorDashboardSalesStat({
        basis: "purchases",
        salesTrailing12Mo: 900,
        lifetime: 2_000,
        categorySharePct: 12,
      }),
    ).toMatchObject({ label: "Sales (Trailing 12 Mo)", value: 900 })
  })

  it("never presents contract value as sales when there are no purchase rows", () => {
    const stat = vendorDashboardSalesStat({
      basis: "contract_value",
      salesTrailing12Mo: 5_000,
      lifetime: 5_000,
      categorySharePct: 0,
    })
    expect(stat.label).toBe("Contract Value")
    expect(stat.label).not.toMatch(/sales/i)
    expect(stat.value).toBe(5_000)
    expect(stat.sublabel).toContain(NO_PURCHASE_DATA_LABEL)
  })
})

describe("market share page industry average", () => {
  it("compares against the pre-Dec-1 25% industry average", () => {
    expect(INDUSTRY_AVERAGE_SHARE_PCT).toBe(25)
  })
})

describe("marketShareCategoryRows", () => {
  it("keeps each server category as its own row, with no client-side merge", () => {
    const rows = marketShareCategoryRows([
      { category: "Spine Implants", vendorShare: 100, totalMarket: 400, trend: null },
      { category: "Spinal Implants", vendorShare: 300, totalMarket: 400, trend: "up" },
      { category: "Empty", vendorShare: 0, totalMarket: 0, trend: null },
    ])
    expect(rows).toEqual([
      { category: "Spinal Implants", yourSpend: 300, totalMarket: 400, sharePct: 75, trend: "up" },
      { category: "Spine Implants", yourSpend: 100, totalMarket: 400, sharePct: 25, trend: null },
      { category: "Empty", yourSpend: 0, totalMarket: 0, sharePct: 0, trend: null },
    ])
  })
})

describe("vendor contract header labels", () => {
  it("states spend as a share of contract value, with no ceiling", () => {
    expect(contractValueShareLabel(150, 100)).toBe("150.0% of contract value")
    expect(contractValueShareLabel(50, 0)).toBe("")
  })

  it("names the effective-rate basis", () => {
    expect(effectiveRateLabel(3.456)).toBe(
      "3.46% effective rate (earned ÷ matched spend in earned periods)",
    )
  })
})
