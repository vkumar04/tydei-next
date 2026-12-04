import { describe, it, expect } from "vitest"
import { DEFAULT_FACILITY_ASSUMPTIONS } from "@/lib/financial-analysis/prospective-impact-model"
import {
  buildDashboardModel,
  netRevenueBasisLabel,
  resolveRevenueBasis,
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
  it("reports the priced-case margin with its coverage", () => {
    const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())
    expect(model.margin).toEqual({
      measuredPct: 0.42,
      contractedPct: 0.42,
      pricedCaseCount: 40,
      estimatedCaseCount: 0,
      caseCount: 50,
    })
  })

  it("is null, never a flat 70%, when nothing is priced", () => {
    const model = buildDashboardModel(
      ASSUMPTIONS,
      50_000,
      facilityData({ avgMarginPct: null, contractedMarginPct: null }),
    )
    expect(model.margin.measuredPct).toBeNull()
  })
})

describe("buildDashboardModel — individual impact", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData())

  it("puts no case margin, case count or per-case figure on a category row", () => {
    for (const r of model.categoryImpact) {
      expect(Object.keys(r).sort()).toEqual(["annualImpact", "category", "marginLiftPoints"])
    }
  })

  it("shows the lift in points of facility revenue, summing to the headline lift", () => {
    expect(model.categoryImpact[1]!.marginLiftPoints).toBeCloseTo((7_500 / 5_000_000) * 100, 9)
    const sum = model.categoryImpact.reduce((s, r) => s + r.marginLiftPoints, 0)
    expect(sum).toBeCloseTo(model.prospective.impact.impactToMarginPoints, 9)
  })
})

describe("buildDashboardModel — revenue basis", () => {
  it("is implied when the loader implied revenue from spend", () => {
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }))
    expect(m.revenueBasis).toBe("implied")
    expect(netRevenueBasisLabel(m.revenueBasis)).toBe(
      "implied: supply spend ÷ 30% assumed supply cost",
    )
  })

  it("follows the caller's revenue control", () => {
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }), {
      revenueBasis: "entered",
    })
    expect(m.revenueBasis).toBe("entered")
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

  it("is built only from facility-data components, without DCF", () => {
    expect(model.opportunityScore!.components.map((c) => c.key)).toEqual([
      "ebitdaImpact",
      "marginImpact",
      "vendorConcentration",
    ])
  })

  it("reads vendor concentration from the facility's own top vendor", () => {
    const conc = model.opportunityScore!.components.find(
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
    expect(m.opportunityScore!.components.map((c) => c.key)).not.toContain(
      "vendorConcentration",
    )
  })

  it("is hidden while revenue is implied", () => {
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }))
    expect(m.opportunityScore).toBeNull()
  })

  it("is shown for revenue the user entered", () => {
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }), {
      revenueBasis: "entered",
    })
    expect(m.opportunityScore).not.toBeNull()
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

describe("resolveRevenueBasis — which revenue the score may trust", () => {
  const impliedSeed = { avgReimbursementPerCase: 176_895, implied: true }
  const measuredSeed = { avgReimbursementPerCase: 12_000, implied: false }

  it("Actuals with implied revenue is measured_partial, and the score stays hidden", () => {
    const basis = resolveRevenueBasis({
      mode: "actuals",
      avgReimbursementPerCase: 176_895,
      seed: impliedSeed,
      revenueIsImplied: true,
    })
    expect(basis).toBe("measured_partial")
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }), {
      revenueBasis: basis,
    })
    expect(m.opportunityScore).toBeNull()
    expect(netRevenueBasisLabel(basis)).toBe("measured on priced cases only, below supply spend")
  })

  it("Actuals with coherent revenue is measured", () => {
    expect(
      resolveRevenueBasis({
        mode: "actuals",
        avgReimbursementPerCase: 12_000,
        seed: measuredSeed,
        revenueIsImplied: false,
      }),
    ).toBe("measured")
  })

  it("an untouched non-implied seed in Manual is measured, not entered", () => {
    expect(
      resolveRevenueBasis({
        mode: "manual",
        avgReimbursementPerCase: 12_000,
        seed: measuredSeed,
        revenueIsImplied: false,
      }),
    ).toBe("measured")
  })

  it("an untouched implied seed in Manual is implied", () => {
    expect(
      resolveRevenueBasis({
        mode: "manual",
        avgReimbursementPerCase: 176_895,
        seed: impliedSeed,
        revenueIsImplied: true,
      }),
    ).toBe("implied")
  })

  it("a value the user changed is entered, and the score is shown", () => {
    const basis = resolveRevenueBasis({
      mode: "manual",
      avgReimbursementPerCase: 25_000,
      seed: impliedSeed,
      revenueIsImplied: true,
    })
    expect(basis).toBe("entered")
    const m = buildDashboardModel(ASSUMPTIONS, 50_000, facilityData({ revenueIsImplied: true }), {
      revenueBasis: basis,
    })
    expect(m.opportunityScore).not.toBeNull()
  })
})
