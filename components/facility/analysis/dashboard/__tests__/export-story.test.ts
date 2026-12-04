import { describe, it, expect } from "vitest"
import {
  computeFacilityProspectiveModel,
  DEFAULT_FACILITY_ASSUMPTIONS,
} from "@/lib/financial-analysis/prospective-impact-model"
import {
  buildNarrative,
  buildAnalysisCsv,
  buildAnalysisPdfPayload,
} from "@/components/facility/analysis/dashboard/export-analysis"
import {
  buildDashboardModel,
  type DashboardModel,
} from "@/components/facility/analysis/dashboard/model"
import { generateAnalysisReportPDF } from "@/lib/pdf/analysis-report"

describe("buildNarrative (Analysis export story)", () => {
  const prospective = computeFacilityProspectiveModel(
    DEFAULT_FACILITY_ASSUMPTIONS,
    625_879,
  )
  const model = { prospective, revenueBasis: "implied" } as unknown as DashboardModel
  const text = buildNarrative(model, DEFAULT_FACILITY_ASSUMPTIONS)

  it("says the net revenue is implied and names the 30% assumptions", () => {
    expect(text).toContain("implied: supply spend ÷ 30% assumed supply cost")
    expect(text).toContain("assumed 30% EBITDA margin")
  })

  it("walks the full chain spend → revenue → EBITDA → DCF", () => {
    expect(text).toMatch(/net revenue/i)
    expect(text).toMatch(/supply spend/i)
    expect(text).toMatch(/EBITDA/)
    expect(text).toMatch(/enterprise value \(DCF\)/i)
  })

  it("splits the DCF into explicit window + terminal value", () => {
    expect(text).toMatch(/explicit/i)
    expect(text).toMatch(/terminal value/i)
  })

  it("describes the negotiated-saving lift when savings > 0", () => {
    expect(text).toMatch(/supply saving/i)
    expect(text).toMatch(/margin pts/i)
    expect(text).toMatch(/enterprise value at a \d+x exit/i)
  })

  it("prompts to model a saving when there is none", () => {
    const noSaving = {
      prospective: computeFacilityProspectiveModel(DEFAULT_FACILITY_ASSUMPTIONS, 0),
    } as unknown as DashboardModel
    expect(buildNarrative(noSaving, DEFAULT_FACILITY_ASSUMPTIONS)).toMatch(
      /Model a negotiated supply saving/i,
    )
  })
})

describe("buildAnalysisCsv (export completeness)", () => {
  const model = buildDashboardModel(
    DEFAULT_FACILITY_ASSUMPTIONS,
    625_879,
  )
  const csv = buildAnalysisCsv(model, DEFAULT_FACILITY_ASSUMPTIONS)

  it("includes every core dashboard section header", () => {
    for (const header of [
      "Current State Analysis",
      "Summary",
      "Financial Assumptions",
      "Category Spend & ASP",
      "Vendor share of facility spend",
      "Supply spend by category",
      "Individual Impact by Category",
      "Enterprise Value Impact",
    ]) {
      expect(csv).toContain(header)
    }
  })

  it("drops the constant-driven sections", () => {
    for (const gone of [
      "EBITDA to EV Waterfall",
      "Managed Care",
      "% of Medicare",
      "Payback",
      "Contribution Margin",
      "Vendor Market Share",
      "Above Benchmark ASP",
      "historical",
    ]) {
      expect(csv).not.toContain(gone)
    }
    expect(csv).not.toMatch(/top \d+%/i)
  })

  it("keeps one EV row, labelled as a 12x modeled estimate", () => {
    expect(csv).toContain("Modeled estimate at 12x EBITDA, from the assumptions above")
    expect(csv).not.toMatch(/conservative|aggressive/i)
  })

  it("hides the opportunity score while revenue is implied", () => {
    expect(model.opportunityScore).toBeNull()
    expect(csv).toContain("The opportunity score needs measured revenue")
    expect(csv).not.toContain("Overall (Modeled score)")
  })

  it("labels the opportunity score as a modeled score with stated targets once revenue is entered", () => {
    const entered = buildDashboardModel(DEFAULT_FACILITY_ASSUMPTIONS, 625_879, undefined, {
      revenueBasis: "entered",
    })
    const c = buildAnalysisCsv(entered, DEFAULT_FACILITY_ASSUMPTIONS)
    expect(c).toContain("Overall (Modeled score)")
    expect(c).toContain("+8% of EBITDA")
    expect(c).toContain("+2.0 margin pts")
    for (const gone of ["DCF Impact", "Cash Flow Timing", "Growth Alignment", "Technology Enablement"]) {
      expect(c).not.toContain(gone)
    }
  })

  it("labels conversion targets as an estimate by spend share and quantity share", () => {
    expect(csv).toContain("Savings allocated by spend share (estimate)")
    expect(csv).toContain("Quantity Share")
    expect(csv).not.toMatch(/Behavior|physician/i)
  })

  it("labels implied net revenue and the assumed EBITDA margin in the summary", () => {
    expect(csv).toContain("Net Revenue (implied: supply spend ÷ 30% assumed supply cost)")
    expect(csv).toContain("EBITDA (assumed 30% EBITDA margin)")
  })

  it("puts no case margin, case count or per-case figure in Individual Impact", () => {
    expect(csv).toContain("Margin Lift (pts of facility revenue)")
    for (const gone of ["Assumed Margin", "Case Margin %", "New Margin", "Impact / Case", "$ / Case"]) {
      expect(csv).not.toContain(gone)
    }
  })

  it("prints no coverage line when there are no cases", () => {
    expect(csv).toContain("— (no case data)")
    expect(csv).not.toContain("0 of 0")
    expect(csv).not.toContain("Assumed margin")
  })
})

describe("buildAnalysisPdfPayload (server-side PDF payload)", () => {
  const model = buildDashboardModel(
    DEFAULT_FACILITY_ASSUMPTIONS,
    625_879,
  )
  const payload = buildAnalysisPdfPayload(
    model,
    DEFAULT_FACILITY_ASSUMPTIONS,
    "Live COG",
  )

  it("carries the narrative + every dashboard section", () => {
    expect(payload.sourceLabel).toBe("Live COG")
    expect(payload.narrative).toMatch(/net revenue/i)
    expect(payload.current.dcf).toBe(model.prospective.current.dcf)
    expect(payload.impact.annualSupplySavings).toBe(
      model.prospective.impact.annualSupplySavings,
    )
    expect(payload.categoryAsp.length).toBe(model.categoryAsp.length)
    expect(payload.vendorShare.length).toBe(model.vendorShare.length)
    expect(payload.supplySpend.length).toBe(model.supplySpend.length)
    expect(payload.categoryImpact.length).toBe(model.categoryImpact.length)
    expect(payload.enterpriseValue).toEqual(model.enterpriseValue)
  })

  it("carries the modeled score + conversion targets and nothing constant-driven", () => {
    expect(payload.ai.opportunityOverall).toBeNull()
    expect(payload.ai.opportunityNote).toMatch(/needs measured revenue/)
    expect(payload.ai).not.toHaveProperty("opportunityTopPercentile")
    expect(payload.ai).not.toHaveProperty("waterfallFutureEbitda")
    expect(payload.ai).not.toHaveProperty("waterfallIncrementalEv")
    expect(payload.ai).not.toHaveProperty("managedCareLowPct")
    expect(payload.ai).not.toHaveProperty("paybackYears")
    expect(payload.conversionTargets.targets.length).toBe(
      model.conversionTargets.targets.length,
    )
    for (const t of payload.conversionTargets.targets) {
      expect(t).not.toHaveProperty("aboveBenchmarkAsp")
    }
  })

  it("carries the margin basis", () => {
    expect(payload.margin).toEqual(model.margin)
    expect(payload.netRevenueBasis).toBe("implied: supply spend ÷ 30% assumed supply cost")
    expect(payload.ebitdaBasis).toBe("assumed 30% EBITDA margin")
  })

  it("renders a PDF whose text drops the removed figures", () => {
    const bytes = generateAnalysisReportPDF(payload)
    const text = Buffer.from(bytes).toString("latin1")
    expect(text).toContain("Supply spend by category")
    expect(text).toContain("Vendor share of facility spend")
    expect(text).toContain("needs measured revenue")
    expect(text).toContain("assumed supply cost")
    expect(text).toContain("Quantity Share")
    expect(text).toContain("Savings allocated by spend share")
    expect(text).toContain("Modeled estimate at 12x EBITDA")
    for (const gone of [
      "Waterfall",
      "waterfall",
      "Managed care",
      "Medicare",
      "Payback",
      "Contribution Margin",
      "Above Benchmark",
      "Conservative",
      "Aggressive",
      "Behavior",
      "0 of 0",
      "New Margin",
    ]) {
      expect(text).not.toContain(gone)
    }
  })

  it("resolves the terminal-growth default so the server never guesses", () => {
    const noTerminal = { ...DEFAULT_FACILITY_ASSUMPTIONS, terminalGrowthPct: undefined }
    const p = buildAnalysisPdfPayload(model, noTerminal, "Live COG")
    expect(p.assumptions.terminalGrowthPct).toBe(0.03)
  })
})
