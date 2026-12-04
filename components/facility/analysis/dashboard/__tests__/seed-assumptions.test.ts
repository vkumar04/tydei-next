import { describe, it, expect } from "vitest"
import {
  seedAssumptions,
  seedRevenue,
} from "@/components/facility/analysis/dashboard/analysis-dashboard-client"
import { DEFAULT_FACILITY_ASSUMPTIONS } from "@/lib/financial-analysis/prospective-impact-model"
import {
  AVG_REIMBURSEMENT_SLIDER_MAX,
  avgReimbursementSliderMax,
} from "@/components/facility/analysis/dashboard/current-state-and-assumptions"
import type { FacilityAnalysisData } from "@/lib/actions/facility-analysis-data"

function emptyData(over: Partial<FacilityAnalysisData> = {}): FacilityAnalysisData {
  return {
    currentVendorSpend: 0,
    netRevenue: 0,
    annualCaseVolume: 0,
    measuredReimbursement: 0,
    measuredContractedReimbursement: 0,
    measuredEstimatedReimbursement: 0,
    revenueIsImplied: false,
    reimbursementCoverage: { withRate: 0, estimated: 0, totalCases: 0 },
    categories: [],
    vendors: [],
    topVendorConcentrationPct: 0,
    hasData: false,
    ...over,
  } as FacilityAnalysisData
}

describe("seedAssumptions — no COG data", () => {
  it("never substitutes the demo constants for real zeros", () => {
    const seeded = seedAssumptions(emptyData())
    expect(seeded.currentVendorSpend).toBe(0)
    expect(seeded.annualCaseVolume).toBe(0)
    expect(seeded.netRevenue).toBe(0)
    expect(seeded.currentVendorSpend).not.toBe(
      DEFAULT_FACILITY_ASSUMPTIONS.currentVendorSpend,
    )
    expect(seeded.annualCaseVolume).not.toBe(
      DEFAULT_FACILITY_ASSUMPTIONS.annualCaseVolume,
    )
  })

  it("still seeds the unknowable modeling knobs from defaults", () => {
    const seeded = seedAssumptions(emptyData())
    expect(seeded.ebitdaMarginPct).toBe(DEFAULT_FACILITY_ASSUMPTIONS.ebitdaMarginPct)
    expect(seeded.discountRatePct).toBe(DEFAULT_FACILITY_ASSUMPTIONS.discountRatePct)
  })

  it("returns the illustrative model only on an explicit sample opt-in", () => {
    const sample = seedAssumptions(emptyData(), true)
    expect(sample).toEqual(DEFAULT_FACILITY_ASSUMPTIONS)
  })

  it("passes real facility figures through untouched", () => {
    const seeded = seedAssumptions(
      emptyData({
        currentVendorSpend: 8_100_000,
        netRevenue: 3_500_000,
        annualCaseVolume: 4_200,
        hasData: true,
      }),
    )
    expect(seeded.currentVendorSpend).toBe(8_100_000)
    expect(seeded.netRevenue).toBe(3_500_000)
    expect(seeded.annualCaseVolume).toBe(4_200)
  })

  it("does not fabricate cases on the uploaded-file path either", () => {
    const uploaded = seedAssumptions(
      emptyData({ currentVendorSpend: 2_400_000, hasData: true }),
    )
    expect(uploaded.annualCaseVolume).toBe(0)
  })
})

describe("seedRevenue — implied revenue must not revert to the rejected figure", () => {
  const SPEND = 1_446_360
  const MEASURED = 441_247
  const CASES = 40
  const PROXY = SPEND / 0.3

  function impliedData(): FacilityAnalysisData {
    return emptyData({
      currentVendorSpend: SPEND,
      netRevenue: PROXY,
      measuredReimbursement: MEASURED,
      annualCaseVolume: CASES,
      reimbursementCoverage: { withRate: CASES, estimated: 0, totalCases: CASES },
      revenueIsImplied: true,
      hasData: true,
    })
  }

  it("selects Manual mode when revenue is implied", () => {
    expect(seedRevenue(impliedData()).mode).toBe("manual")
  })

  it("seeds the PROXY per case uncapped, not the measured or priced-case figure", () => {
    const { avgReimbursementPerCase, implied } = seedRevenue(impliedData())
    expect(PROXY / CASES).toBeGreaterThan(AVG_REIMBURSEMENT_SLIDER_MAX)
    expect(avgReimbursementPerCase).toBeCloseTo(PROXY / CASES, 6)
    expect(avgReimbursementPerCase * CASES).toBeCloseTo(PROXY, 4)
    expect(implied).toBe(true)
    expect(Math.round(avgReimbursementPerCase * CASES)).not.toBe(MEASURED)
  })

  it("ignores a priced-case average while revenue is implied", () => {
    const { avgReimbursementPerCase } = seedRevenue({
      ...impliedData(),
      avgCoveredCaseReimbursement: 9_000,
    })
    expect(avgReimbursementPerCase).toBeCloseTo(PROXY / CASES, 6)
  })

  it("widens the slider to fit the seed so it is never clamped", () => {
    const { avgReimbursementPerCase } = seedRevenue(impliedData())
    expect(avgReimbursementSliderMax(avgReimbursementPerCase)).toBe(avgReimbursementPerCase)
    expect(avgReimbursementSliderMax(25_000)).toBe(AVG_REIMBURSEMENT_SLIDER_MAX)
    expect(avgReimbursementSliderMax(150_000, 180_000)).toBe(180_000)
  })

  it("keeps an implied per-case seed below the cap as is", () => {
    const small = emptyData({
      currentVendorSpend: 300_000,
      netRevenue: 1_000_000,
      annualCaseVolume: 40,
      revenueIsImplied: true,
      hasData: true,
    })
    const { avgReimbursementPerCase, implied } = seedRevenue(small)
    expect(avgReimbursementPerCase).toBe(25_000)
    expect(implied).toBe(true)
  })

  it("never renders net revenue below the facility's own supply spend", () => {
    const { avgReimbursementPerCase } = seedRevenue(impliedData())
    expect(avgReimbursementPerCase * CASES).toBeGreaterThan(SPEND)
  })

  it("still seeds from the real covered-case average when revenue is coherent", () => {
    const coherent = emptyData({
      currentVendorSpend: 1_000_000,
      netRevenue: 5_000_000,
      measuredReimbursement: 5_000_000,
      annualCaseVolume: 100,
      reimbursementCoverage: { withRate: 50, estimated: 0, totalCases: 100 },
      revenueIsImplied: false,
      hasData: true,
    })
    const { mode, avgReimbursementPerCase, implied } = seedRevenue(coherent)
    expect(mode).toBe("actuals")
    expect(avgReimbursementPerCase).toBe(5_000_000 / 50)
    expect(implied).toBe(false)
  })
})

describe("no case data — spend must still produce coherent revenue", () => {
  const SPEND = 25_500_000
  const PROXY = SPEND / 0.3

  function noCases(): FacilityAnalysisData {
    return emptyData({
      currentVendorSpend: SPEND,
      netRevenue: PROXY,
      annualCaseVolume: 0,
      measuredReimbursement: 0,
      reimbursementCoverage: { withRate: 0, estimated: 0, totalCases: 0 },
      revenueIsImplied: true,
      hasData: true,
    })
  }

  it("does not fabricate a case volume", () => {
    expect(seedAssumptions(noCases()).annualCaseVolume).toBe(0)
  })

  it("keeps the spend-derived proxy as the seeded net revenue", () => {
    expect(seedAssumptions(noCases()).netRevenue).toBe(PROXY)
    expect(seedAssumptions(noCases()).netRevenue).toBeGreaterThan(SPEND)
  })

  it("yields a zero per-case seed, which is why the caller must not multiply by it", () => {
    const { mode, avgReimbursementPerCase } = seedRevenue(noCases())
    expect(mode).toBe("manual")
    expect(avgReimbursementPerCase).toBe(0)
  })
})

describe("no case data — entering a case count must not zero the model", () => {
  const SPEND = 25_500_000
  const PROXY = SPEND / 0.3

  function resolve(perCase: number, cases: number, seededNetRevenue: number) {
    return perCase > 0 ? perCase * cases : seededNetRevenue
  }

  it("holds the proxy when the operator types a case count but has no rate", () => {
    expect(resolve(0, 500, PROXY)).toBe(PROXY)
    expect(resolve(0, 500, PROXY)).toBeGreaterThan(SPEND)
  })

  it("still holds the proxy at zero cases", () => {
    expect(resolve(0, 0, PROXY)).toBe(PROXY)
  })

  it("hands over to the operator as soon as a real rate is supplied", () => {
    expect(resolve(11_000, 500, PROXY)).toBe(5_500_000)
  })

  it("would have produced the regression under the old count-based gate", () => {
    const oldGate = (perCase: number, cases: number, seeded: number) =>
      cases > 0 ? perCase * cases : seeded
    expect(oldGate(0, 500, PROXY)).toBe(0)
    expect(resolve(0, 500, PROXY)).not.toBe(0)
  })
})

describe("derived values must not contaminate their own source state", () => {
  const PROXY = 25_500_000 / 0.3

  const editField = (
    given: { netRevenue: number; annualCaseVolume: number },
    key: "annualCaseVolume",
    value: number,
  ) => ({ ...given, [key]: value })

  const effectiveRevenue = (perCase: number, cases: number, seeded: number) =>
    perCase > 0 ? perCase * cases : seeded

  it("survives repeated edits without zeroing the seed", () => {
    let assumptions = { netRevenue: PROXY, annualCaseVolume: 0 }
    const perCase = 0

    assumptions = editField(assumptions, "annualCaseVolume", 500)
    expect(effectiveRevenue(perCase, assumptions.annualCaseVolume, assumptions.netRevenue)).toBe(PROXY)

    assumptions = editField(assumptions, "annualCaseVolume", 0)
    expect(assumptions.netRevenue).toBe(PROXY)
    expect(effectiveRevenue(perCase, assumptions.annualCaseVolume, assumptions.netRevenue)).toBe(PROXY)
  })

  it("shows how the old wiring made the collapse permanent", () => {
    let assumptions = { netRevenue: PROXY, annualCaseVolume: 0 }
    const perCase = 0
    const oldEffective = (cases: number, seeded: number) => (cases > 0 ? perCase * cases : seeded)

    const derived = { ...assumptions, netRevenue: oldEffective(assumptions.annualCaseVolume, assumptions.netRevenue) }
    assumptions = editField(derived, "annualCaseVolume", 500)
    const contaminated = { ...assumptions, netRevenue: oldEffective(500, assumptions.netRevenue) }
    assumptions = editField(contaminated, "annualCaseVolume", 0)

    expect(assumptions.netRevenue).toBe(0)
    expect(oldEffective(0, assumptions.netRevenue)).toBe(0)
  })
})
