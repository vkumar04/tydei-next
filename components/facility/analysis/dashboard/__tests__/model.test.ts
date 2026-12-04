import { describe, it, expect } from "vitest"
import { DEFAULT_FACILITY_ASSUMPTIONS } from "@/lib/financial-analysis/prospective-impact-model"
import {
  ASSUMED_MARGIN_DEFAULT,
  buildDashboardModel,
} from "@/components/facility/analysis/dashboard/model"
import type { FacilityAnalysisData } from "@/lib/actions/facility-analysis-data"
import { UNCATEGORIZED_CATEGORY } from "@/lib/contracts/category-canonical"

function facilityData(over: Partial<FacilityAnalysisData> = {}): FacilityAnalysisData {
  return {
    currentVendorSpend: 1_000_000,
    windowStart: "",
    windowEnd: "",
    windowMonths: 12,
    avgMonthlySpend: 1_000_000 / 12,
    annualizedVendorSpend: 1_000_000,
    availableCategories: [],
    netRevenue: 5_000_000,
    revenueIsImplied: false,
    measuredReimbursement: 5_000_000,
    measuredContractedReimbursement: 5_000_000,
    measuredEstimatedReimbursement: 0,
    reimbursementCoverage: { withRate: 40, estimated: 0, totalCases: 50 },
    avgCoveredCaseReimbursement: 125_000,
    annualCaseVolume: 50,
    avgMarginPct: 0.42,
    contractedMarginPct: 0.42,
    categories: [
      { category: UNCATEGORIZED_CATEGORY, spendShare: 0.8, asp: 400, volumeShare: 0.85 },
      { category: "Spine", spendShare: 0.15, asp: 4_000, volumeShare: 0.1 },
      { category: "Trauma", spendShare: 0.05, asp: 700, volumeShare: 0.05 },
    ],
    vendors: [
      { vendor: "Alpha", spendShare: 0.6 },
      { vendor: "Beta", spendShare: 0.4 },
    ],
    topVendorConcentrationPct: 0.6,
    hasData: true,
    ...over,
  }
}

const ASSUMPTIONS = {
  ...DEFAULT_FACILITY_ASSUMPTIONS,
  currentVendorSpend: 1_000_000,
  netRevenue: 5_000_000,
  annualCaseVolume: 50,
}

describe("buildDashboardModel — removed constant-driven surfaces", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())

  it("has no EV waterfall, payback or managed-care output", () => {
    expect(model).not.toHaveProperty("waterfall")
    expect(model).not.toHaveProperty("payback")
    expect(model).not.toHaveProperty("managedCare")
  })

  it("keeps one EV figure: the expected 12x scenario of the prospective model", () => {
    expect(model.enterpriseValue.multiple).toBe(12)
    const expected = model.prospective.impact.enterpriseValue.find(
      (e) => e.scenario === "expected",
    )
    expect(model.enterpriseValue).toEqual(expected)
  })
})

describe("buildDashboardModel — facility margin", () => {
  it("uses the priced-case margin when cases are priced", () => {
    const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData(), {
      assumedMarginPct: 0.55,
    })
    expect(model.margin.measuredPct).toBe(0.42)
    expect(model.margin.usedPct).toBe(0.42)
    expect(model.margin.isAssumed).toBe(false)
    expect(model.margin.pricedCaseCount).toBe(40)
    expect(model.margin.caseCount).toBe(50)
    expect(model.categoryImpact.every((r) => r.marginPct === 0.42)).toBe(true)
  })

  it("falls back to the assumed slider margin when nothing is priced", () => {
    const model = buildDashboardModel(
      ASSUMPTIONS,
      50_000,
      facilityData({ avgMarginPct: null, contractedMarginPct: null }),
      { assumedMarginPct: 0.55 },
    )
    expect(model.margin.measuredPct).toBeNull()
    expect(model.margin.usedPct).toBe(0.55)
    expect(model.margin.isAssumed).toBe(true)
    expect(model.categoryImpact.every((r) => r.marginPct === 0.55)).toBe(true)
  })

  it("defaults the assumed margin to 70%", () => {
    const model = buildDashboardModel(
      ASSUMPTIONS,
      50_000,
      facilityData({ avgMarginPct: null, contractedMarginPct: null }),
    )
    expect(ASSUMED_MARGIN_DEFAULT).toBe(0.7)
    expect(model.margin.usedPct).toBe(0.7)
  })

  it("never applies a flat 70% when the facility has a priced margin", () => {
    const model = buildDashboardModel(
      ASSUMPTIONS,
      50_000,
      facilityData({ avgMarginPct: -0.12 }),
    )
    expect(model.margin.usedPct).toBe(-0.12)
  })
})

describe("buildDashboardModel — supply spend by category", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())

  it("has spend and share per category, and no margin or case columns", () => {
    expect(model).not.toHaveProperty("contributionMargin")
    expect(model.supplySpend).toEqual([
      { category: UNCATEGORIZED_CATEGORY, spend: 800_000, share: 0.8 },
      { category: "Spine", spend: 150_000, share: 0.15 },
      { category: "Trauma", spend: 50_000, share: 0.05 },
    ])
  })
})

describe("buildDashboardModel — opportunity score", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())

  it("is built only from facility-data components", () => {
    expect(model.opportunityScore.components.map((c) => c.key)).toEqual([
      "ebitdaImpact",
      "marginImpact",
      "dcfImpact",
      "vendorConcentration",
    ])
  })

  it("reads vendor concentration from the facility's own top vendor", () => {
    const conc = model.opportunityScore.components.find(
      (c) => c.key === "vendorConcentration",
    )!
    expect(conc.score).toBeCloseTo(40, 6)
  })

  it("drops vendor concentration when there are no vendors", () => {
    const m = buildDashboardModel(
      ASSUMPTIONS,
      50_000,
      facilityData({ vendors: [], topVendorConcentrationPct: 0 }),
    )
    expect(m.opportunityScore.components.map((c) => c.key)).not.toContain(
      "vendorConcentration",
    )
  })
})

describe("buildDashboardModel — conversion targets", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())

  it("allocates savings by spend share and never recommends the uncategorized bucket", () => {
    expect(model.conversionTargets.targets.map((t) => t.category)).toEqual([
      "Spine",
      "Trauma",
    ])
    expect(model.conversionTargets.targets[0]!.savingsOpportunity).toBeCloseTo(7_500, 6)
    expect(model.conversionTargets.unallocatedBenefit).toBeCloseTo(40_000, 6)
  })

  it("carries no benchmark-ASP flag", () => {
    for (const t of model.conversionTargets.targets) {
      expect(t).not.toHaveProperty("aboveBenchmarkAsp")
    }
  })
})
