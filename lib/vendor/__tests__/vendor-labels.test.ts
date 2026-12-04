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
  EFFECTIVE_RATE_HIDDEN_NOTE,
  contractValueShareLabel,
  effectiveRateLabel,
  topTierRatePct,
  vendorEffectiveRate,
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

  it("labels the effective rate plainly", () => {
    expect(effectiveRateLabel(3.456)).toBe("3.46% effective rate")
  })

  it("takes the highest percent tier as the rate ceiling and ignores dollar tiers", () => {
    expect(
      topTierRatePct([
        {
          termType: "spend_rebate",
          tiers: [
            { rebateType: "percent_of_spend", rebateValue: 0.02 },
            { rebateType: "percent_of_spend", rebateValue: 0.04 },
            { rebateType: "fixed_rebate", rebateValue: 30_000 },
          ],
        },
      ]),
    ).toBe(4)
    expect(
      topTierRatePct([{ termType: "spend_rebate", tiers: [{ rebateType: "fixed_rebate", rebateValue: 30_000 }] }]),
    ).toBeNull()
    expect(topTierRatePct([])).toBeNull()
  })

  it("skips a carve-out term's tiers and takes the highest pricing carve-out rate instead", () => {
    const carveOut = { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] }
    expect(topTierRatePct([carveOut], 0.1885)).toBeCloseTo(18.85, 6)
    expect(topTierRatePct([carveOut], null)).toBeNull()
    expect(
      topTierRatePct(
        [carveOut, { termType: "spend_rebate", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0.25 }] }],
        0.1885,
      ),
    ).toBe(25)
  })

  it("falls back to the percent-tier ceiling when a carve-out term has no priced carve rate", () => {
    const carveOut = { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] }
    const ladder = { termType: "spend_rebate", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0.2 }] }
    expect(topTierRatePct([carveOut, ladder], null)).toBe(20)
    expect(vendorEffectiveRate(2_681, 10_000, topTierRatePct([carveOut, ladder], null))).toEqual({
      ratePct: null,
      hidden: true,
    })
    expect(vendorEffectiveRate(1_500, 10_000, topTierRatePct([carveOut, ladder], null)).hidden).toBe(false)
  })

  it("shows Flex (17.51% earned, 18.85% carve-out rate) and hides S&N (26.81% over a 20% top tier)", () => {
    const carveOut = { termType: "carve_out", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0 }] }
    expect(vendorEffectiveRate(1_751, 10_000, topTierRatePct([carveOut], 0.1885))).toEqual({
      ratePct: 17.51,
      hidden: false,
    })
    const sn = { termType: "spend_rebate", tiers: [{ rebateType: "percent_of_spend", rebateValue: 0.2 }] }
    expect(vendorEffectiveRate(2_681, 10_000, topTierRatePct([sn]))).toEqual({ ratePct: null, hidden: true })
  })

  it("shows the vendor rate at or under the top tier rate and hides it above", () => {
    expect(vendorEffectiveRate(300, 10_000, 4)).toEqual({ ratePct: 3, hidden: false })
    expect(vendorEffectiveRate(400, 10_000, 4)).toEqual({ ratePct: 4, hidden: false })
    expect(vendorEffectiveRate(500, 10_000, 4)).toEqual({ ratePct: null, hidden: true })
  })

  it("caps the vendor rate at 100% when no percent tier sets a ceiling", () => {
    expect(vendorEffectiveRate(5_000, 10_000, null)).toEqual({ ratePct: 50, hidden: false })
    expect(vendorEffectiveRate(12_000, 10_000, null)).toEqual({ ratePct: null, hidden: true })
    expect(vendorEffectiveRate(12_000, 10_000, 150)).toEqual({ ratePct: null, hidden: true })
  })

  it("has no rate and nothing hidden when there is no spend", () => {
    expect(vendorEffectiveRate(500, 0, 4)).toEqual({ ratePct: null, hidden: false })
  })

  it("explains a hidden rate by the facility's wider spend basis", () => {
    expect(EFFECTIVE_RATE_HIDDEN_NOTE).toMatch(/contract-tagged/)
  })
})
