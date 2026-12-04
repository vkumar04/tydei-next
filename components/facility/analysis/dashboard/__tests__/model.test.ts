import { describe, it, expect } from "vitest"
import {
  DEFAULT_FACILITY_ASSUMPTIONS,
  EV_MULTIPLES,
} from "@/lib/financial-analysis/prospective-impact-model"
import {
  buildDashboardModel,
  DEFAULT_AI_INPUTS,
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
    netRevenue: 1_000_000 / 0.3,
    revenueIsImplied: true,
    measuredReimbursement: 0,
    reimbursementCoverage: { withRate: 0, totalCases: 50 },
    avgCoveredCaseReimbursement: 0,
    annualCaseVolume: 50,
    avgMarginPct: 0.7,
    categories: [
      { category: UNCATEGORIZED_CATEGORY, spendShare: 0.8, asp: 400, volumeShare: 0.85, marginPct: 0.7 },
      { category: "Spine", spendShare: 0.15, asp: 4_000, volumeShare: 0.1, marginPct: 0.7 },
      { category: "Trauma", spendShare: 0.05, asp: 700, volumeShare: 0.05, marginPct: 0.7 },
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
  netRevenue: 1_000_000 / 0.3,
  annualCaseVolume: 50,
}

describe("buildDashboardModel — Charles's analysis surfaces", () => {
  const model = buildDashboardModel(ASSUMPTIONS, 50_000, DEFAULT_AI_INPUTS, facilityData())

  it("prices enterprise value at 10x, 12x and 14x", () => {
    expect(EV_MULTIPLES).toEqual({ conservative: 10, expected: 12, aggressive: 14 })
    expect(model.prospective.impact.enterpriseValue.map((e) => e.multiple)).toEqual([10, 12, 14])
  })

  it("carries the EBITDA & EV waterfall, payback and managed-care outputs", () => {
    expect(model.waterfall.ev.multiple).toBe(12)
    expect(model.payback.scenarios.map((s) => s.paybackYears)).toEqual([4.2, 2.8, 1.9])
    expect(model.managedCare.lowPct).toBeGreaterThan(100)
    expect(model.managedCare.highPct).toBeGreaterThan(model.managedCare.lowPct)
  })

  it("scores the opportunity on seven weighted parts with no historical rank", () => {
    expect(model.opportunityScore.components.map((c) => c.weight)).toEqual([
      30, 20, 15, 10, 10, 10, 5,
    ])
    expect(model.opportunityScore).not.toHaveProperty("topPercentile")
    expect(model.opportunityScore.headline).not.toMatch(/top \d+%|historical/i)
  })

  it("shows Contribution Margin by Procedure at the facility margin", () => {
    const spine = model.contributionMargin.find((r) => r.procedure === "Spine")!
    expect(spine.marginPct).toBe(0.7)
    expect(spine.cases).toBe(5)
    expect(spine.contributionMargin).toBeCloseTo(ASSUMPTIONS.netRevenue * 0.1 * 0.7, 6)
  })

  it("never recommends the uncategorized bucket as a conversion target", () => {
    expect(model.conversionTargets.targets.map((t) => t.category)).not.toContain(
      UNCATEGORIZED_CATEGORY,
    )
    expect(model.conversionTargets.unallocatedBenefit).toBeCloseTo(50_000 * 0.8, 6)
    expect(model.conversionTargets.headline).toMatch(/physician behavior change/)
  })
})
