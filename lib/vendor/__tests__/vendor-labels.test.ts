import { describe, expect, it } from "vitest"
import {
  VENDOR_CATEGORY_SHARE_LABEL,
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

  it("labels dashboard sales as all sales and the share as category share", () => {
    const text = vendorDashboardSalesSublabel(12_500_000, 23.456)
    expect(text).toMatch(/^all sales, lifetime /)
    expect(text).toContain("23.5% share in your categories (all time)")
    expect(text).not.toMatch(/market share/)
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
