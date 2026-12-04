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
  DEFAULT_AI_INPUTS,
  type DashboardModel,
} from "@/components/facility/analysis/dashboard/model"

describe("buildNarrative (Analysis export story)", () => {
  const prospective = computeFacilityProspectiveModel(
    DEFAULT_FACILITY_ASSUMPTIONS,
    625_879,
  )
  const model = { prospective } as unknown as DashboardModel
  const text = buildNarrative(model, DEFAULT_FACILITY_ASSUMPTIONS)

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
    DEFAULT_AI_INPUTS,
  )
  const csv = buildAnalysisCsv(model, DEFAULT_FACILITY_ASSUMPTIONS)

  it("includes every core dashboard section header", () => {
    for (const header of [
      "Current State Analysis",
      "Summary",
      "Financial Assumptions",
      "Category Spend & ASP",
      "Vendor Market Share",
      "Contribution Margin by Procedure",
      "Individual Impact by Category",
      "Enterprise Value Impact",
    ]) {
      expect(csv).toContain(header)
    }
  })

  it("includes the AI Prospective Impact Engine layer", () => {
    for (const header of [
      "AI Prospective Impact Engine",
      "Contract Opportunity Score",
      "EBITDA to EV Waterfall",
      "Managed Care Reimbursement",
      "Payback Analysis",
    ]) {
      expect(csv).toContain(header)
    }
    expect(csv).toMatch(/EBITDA Impact/)
    expect(csv).toMatch(/Future EBITDA/)
    expect(csv).toMatch(/conservative/)
    expect(csv).toMatch(/% of Medicare/)
  })

  it("includes the Conversion Targets card (headline + per-target rows)", () => {
    expect(csv).toContain("Conversion Targets")
    expect(csv).toContain("Above Benchmark ASP")
    expect(csv).toMatch(/Converting \d+% of .+ volume yields/)
    expect(csv).toMatch(/Behavior Change/)
  })
})

describe("buildAnalysisPdfPayload (server-side PDF payload)", () => {
  const model = buildDashboardModel(
    DEFAULT_FACILITY_ASSUMPTIONS,
    625_879,
    DEFAULT_AI_INPUTS,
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
    expect(payload.contributionMargin.length).toBe(model.contributionMargin.length)
    expect(payload.categoryImpact.length).toBe(model.categoryImpact.length)
    expect(payload.enterpriseValue.length).toBe(
      model.prospective.impact.enterpriseValue.length,
    )
  })

  it("carries the AI layer + conversion targets", () => {
    expect(payload.ai.opportunityOverall).toBe(model.opportunityScore.overall)
    expect(payload.ai).not.toHaveProperty("opportunityTopPercentile")
    expect(payload.ai.waterfallFutureEbitda).toBe(model.waterfall.futureEbitda)
    expect(payload.ai.paybackYears.length).toBe(model.payback.scenarios.length)
    expect(payload.conversionTargets.targets.length).toBe(
      model.conversionTargets.targets.length,
    )
  })

  it("resolves the terminal-growth default so the server never guesses", () => {
    const noTerminal = { ...DEFAULT_FACILITY_ASSUMPTIONS, terminalGrowthPct: undefined }
    const p = buildAnalysisPdfPayload(model, noTerminal, "Live COG")
    expect(p.assumptions.terminalGrowthPct).toBe(0.03)
  })
})
