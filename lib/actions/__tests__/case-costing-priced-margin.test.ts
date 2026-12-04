import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pricedCaseMargin, surgeonMarginPct } from "@/lib/case-costing/priced-margin"

interface CaseRow {
  facilityId: string
  surgeonName: string | null
  primaryCptCode: string | null
  payorClass: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: "stored"
}

let caseRows: CaseRow[] = []

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(async ({ where }: { where: { facilityId: string } }) =>
        caseRows
          .filter((r) => r.facilityId === where.facilityId)
          .map((r) => ({ ...r, dateOfSurgery: new Date("2026-02-01"), procedures: [] })),
      ),
    },
    payorContract: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import {
  getFacilityAveragesForFacility,
  getSurgeonScorecardsForFacility,
} from "@/lib/actions/case-costing/surgeons"

const caseRow = (surgeonName: string, totalSpend: number, totalReimbursement: number): CaseRow => ({
  facilityId: "fac-1",
  surgeonName,
  primaryCptCode: "27698",
  payorClass: "Anthem BCBS",
  totalSpend,
  totalReimbursement,
  reimbursementBasis: "stored",
})

beforeEach(() => {
  caseRows = [
    caseRow("Fantry, Amanda", 231.01, 676.5),
    caseRow("Fantry, Amanda", 204.65, 676.5),
    ...Array.from({ length: 33 }, () => caseRow("Fantry, Amanda", 38_960.37 / 33, 0)),
    ...Array.from({ length: 5 }, () => caseRow("Joyce, Michael", 1_000, 4_000)),
    caseRow("Gabow, Andrew", 6_043, 0),
  ]
})

describe("surgeon scorecard margin % is measured on priced cases", () => {
  it("does not divide every case's spend by the reimbursement of the few priced cases", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    const fantry = surgeons.find((s) => s.name === "Fantry, Amanda")!

    expect(fantry.caseCount).toBe(35)
    expect(fantry.totalSpend).toBeCloseTo(39_396.03, 2)
    expect(fantry.totalReimbursement).toBe(1_353)
    const allCases = ((1_353 - fantry.totalSpend) / 1_353) * 100
    expect(allCases).toBeCloseTo(-2811.8, 1)

    expect(fantry.pricedCaseCount).toBe(2)
    expect(fantry.pricedMargin).toBeCloseTo(1_353 - 435.66, 2)
    expect(fantry.avgMarginPct).toBeNull()
  })

  it("matches the canonical priced-margin reducer per surgeon", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    for (const s of surgeons) {
      const expected = pricedCaseMargin(caseRows.filter((r) => r.surgeonName === s.name))
      expect(s.pricedCaseCount).toBe(expected.pricedCaseCount)
      expect(s.avgMarginPct).toBe(surgeonMarginPct(expected.marginPct, expected.pricedCaseCount))
    }
  })

  it("reports no priced cases instead of a margin for a surgeon with no reimbursement", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    const gabow = surgeons.find((s) => s.name === "Gabow, Andrew")!
    expect(gabow.pricedCaseCount).toBe(0)
    expect(gabow.avgMarginPct).toBeNull()
  })

  it("leaves a fully priced surgeon's margin unchanged", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    const joyce = surgeons.find((s) => s.name === "Joyce, Michael")!
    expect(joyce.pricedCaseCount).toBe(5)
    expect(joyce.avgMarginPct).toBeCloseTo(75, 9)
  })
})

describe("facility average margin % uses the same priced-case basis", () => {
  it("equals the canonical priced-margin reducer over the facility's cases", async () => {
    const averages = await getFacilityAveragesForFacility()
    const expected = pricedCaseMargin(caseRows)
    expect(averages.caseCount).toBe(41)
    expect(averages.pricedCaseCount).toBe(7)
    expect(averages.avgMarginPct).toBe(expected.marginPct)
    expect(averages.avgMarginPct).toBeCloseTo(((21_353 - 5_435.66) / 21_353) * 100, 6)
    expect(averages.avgCaseCost).toBeCloseTo((39_396.03 + 5_000 + 6_043) / 41, 6)
  })
})

describe("margin % surfaces share the priced-margin reducer", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/case-costing/surgeon-derivation.ts",
    "lib/case-costing/facility-averages.ts",
    "lib/case-costing/surgeon-comparison.ts",
    "lib/actions/case-costing/true-margin.ts",
    "lib/actions/case-costing/payor-margin.ts",
    "lib/actions/payor-contracts.ts",
    "lib/actions/cases.ts",
    "app/dashboard/case-costing/reports/reports-client.tsx",
    "lib/pdf/surgeon-scorecard-data.ts",
  ])("%s calls pricedCaseMargin", (p) => {
    expect(src(p)).toContain("pricedCaseMargin(")
  })

  it("the scorecard action does not overwrite the reducer's margin", () => {
    const action = src("lib/actions/case-costing/surgeons.ts")
    expect(action).not.toContain("avgMarginPct")
    expect(action).not.toContain("pricedCaseMargin")
  })

  it.each([
    ["components/facility/case-costing/surgeon-scorecard-columns.tsx", "pricedCoverageLabel(s.pricedCaseCount, s.caseCount)"],
    ["components/facility/case-costing/surgeon-scorecard-columns.tsx", "formatPricedMarginPct(s.avgMarginPct)"],
    ["components/facility/case-costing/case-costing-hero.tsx", "pricedCoverageLabel(pricedCaseCount, marginCaseCount)"],
    ["components/facility/case-costing/case-costing-hero.tsx", "formatPricedMarginPct(avgMarginPct)"],
    ["components/facility/case-costing/financial-tab.tsx", "pricedCoverageLabel(averages.pricedCaseCount, averages.caseCount)"],
    ["components/facility/case-costing/financial-tab.tsx", "formatPricedMarginPct(facilityMarginPct)"],
    ["app/dashboard/case-costing/compare/compare-client.tsx", "formatPricedMarginPct(surgeon.marginPercent)"],
    ["app/dashboard/case-costing/compare/compare-client.tsx", "pricedCoverageLabel("],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "pricedCoverageLabel(trueMargin.summary.pricedCaseCount, trueMargin.summary.caseCount)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "trueMargin.summary.pricedStandardMargin"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "pricedCoverageLabel(report.pricedCaseCount, report.totalCases)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "report.avgMarginPerPricedCase === null"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "pricedCoverageLabel(m.pricedCases, m.cases)"],
    ["components/facility/case-costing/report-surgeon-comparison-columns.tsx", "pricedCoverageLabel(row.original.pricedCases, row.original.cases)"],
    ["components/facility/case-costing/report-surgeon-comparison-columns.tsx", 'header: "Avg Margin / Priced Case"'],
    ["components/facility/case-costing/payor-contract-margin-card.tsx", "pricedCoverageLabel(summary.pricedCases, summary.totalCases)"],
    ["components/facility/case-costing/payor-contract-margin-card.tsx", "formatPricedMarginPct(summary.marginPct)"],
    ["lib/pdf/surgeon-scorecard.ts", "pricedCoverageLabel(report.margin.pricedCaseCount, report.margin.caseCount)"],
  ])("%s shows coverage or a dash: %s", (p, needle) => {
    expect(src(p)).toContain(needle)
  })

  it.each([
    ["components/facility/case-costing/case-costing-hero.tsx", "reimbursementHeadline(split)"],
    ["components/facility/case-costing/case-costing-hero.tsx", "estimatedCoverageSuffix(estimatedCaseCount)"],
    ["components/facility/case-costing/case-costing-hero.tsx", "contractedMarginNote("],
    ["components/facility/case-costing/financial-tab.tsx", "reimbursementHeadline(averages)"],
    ["components/facility/case-costing/financial-tab.tsx", "estimatedCoverageSuffix(averages.estimatedCaseCount)"],
    ["components/facility/case-costing/financial-tab.tsx", "contractedMarginNote(averages)"],
    ["components/facility/case-costing/surgeon-scorecard-columns.tsx", "reimbursementSplitNote(s)"],
    ["components/facility/case-costing/surgeon-scorecard-columns.tsx", "estimatedCoverageSuffix(s.estimatedCaseCount)"],
    ["components/facility/case-costing/surgeons-tab.tsx", "reimbursementHeadline(summary)"],
    ["components/facility/case-costing/surgeons-tab.tsx", "summary.estimatedReimbursementByPayor"],
    ["components/facility/case-costing/case-list-columns.tsx", "<ReimbursementBasisBadge"],
    ["components/facility/case-costing/report-true-margin-columns.tsx", "<ReimbursementBasisBadge"],
    ["components/facility/case-costing/report-surgeon-comparison-columns.tsx", "estimatedCoverageSuffix(row.original.estimatedCases)"],
    ["components/facility/case-costing/payor-contract-margin-card.tsx", "reimbursementSplitNote("],
    ["components/facility/case-costing/payor-contract-margin-card.tsx", "basisCountsLabel(summary.basisCounts)"],
    ["components/facility/case-costing/payor-contract-margin-card.tsx", "formatPricedMarginPct(summary.contractedMarginPct)"],
    ["app/dashboard/case-costing/compare/compare-client.tsx", "estimatedCoverageSuffix(surgeon.estimatedCases)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "reimbursementHeadline(report)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "estimatedCoverageSuffix(trueMargin.summary.estimatedCaseCount)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "estimatedCoverageSuffix(m.estimatedCases)"],
    ["components/facility/analysis/dashboard/current-state-and-assumptions.tsx", "revenue.estimate.estimatedReimbursement"],
    ["components/facility/analysis/dashboard/analysis-dashboard-client.tsx", "effectiveData.measuredEstimatedReimbursement"],
    ["lib/pdf/surgeon-scorecard.ts", "report.margin.split.estimatedReimbursement"],
    ["lib/pdf/surgeon-scorecard.ts", "estimatedCoverageSuffix(report.margin.split.estimatedCaseCount)"],
    ["lib/pdf/surgeon-scorecard.ts", "report.margin.split.contractedMarginPct"],
  ])("%s shows the contracted and estimated split: %s", (p, needle) => {
    expect(src(p)).toContain(needle)
  })

  it("the vendor portal carries no contracted or estimated split", () => {
    for (const p of [
      "lib/actions/vendor-prospective.ts",
      "components/vendor/prospective/facility-current-state.tsx",
    ]) {
      expect(src(p), `${p}`).not.toMatch(
        /estimatedReimbursement|contractedReimbursement|estimatedCaseCount|estimatedCases|estimate:/,
      )
    }
  })

  it.each([
    ["components/facility/case-costing/case-costing-hero.tsx", "!isLoading && estimatedCaseCount > 0 &&"],
    ["components/facility/case-costing/financial-tab.tsx", "averages && averages.estimatedCaseCount > 0 &&"],
    ["components/facility/case-costing/surgeons-tab.tsx", "summary.estimatedCaseCount > 0 &&"],
    ["components/facility/case-costing/surgeons-tab.tsx", "surgeonScorecardColumnsFor(scorecards)"],
    ["app/dashboard/case-costing/reports/reports-client.tsx", "report.estimatedCaseCount > 0 &&"],
    ["lib/pdf/surgeon-scorecard.ts", "hasEstimatedReimbursement(split)"],
  ])("%s adds nothing when no case is estimated: %s", (p, needle) => {
    expect(src(p)).toContain(needle)
  })

  it("the split is formatted by the shared helpers, never rebuilt in a component", () => {
    for (const p of [
      "components/facility/case-costing/case-costing-hero.tsx",
      "components/facility/case-costing/financial-tab.tsx",
      "components/facility/case-costing/surgeon-scorecard-columns.tsx",
      "components/facility/case-costing/surgeons-tab.tsx",
      "components/facility/case-costing/payor-contract-margin-card.tsx",
      "app/dashboard/case-costing/compare/compare-client.tsx",
      "app/dashboard/case-costing/reports/reports-client.tsx",
    ]) {
      expect(src(p), `${p}`).not.toMatch(/reimbursementBasis\s*===\s*"pooled"|basis\s*===\s*"pooled"/)
      expect(src(p), `${p}`).not.toMatch(/contractedReimbursement\s*\+|estimatedReimbursement\s*\+/)
    }
  })

  it("no margin surface turns an unpriced margin into 0%", () => {
    for (const p of [
      "components/facility/case-costing/surgeon-scorecard-columns.tsx",
      "components/facility/case-costing/case-costing-hero.tsx",
      "components/facility/case-costing/case-costing-client.tsx",
      "components/facility/case-costing/financial-tab.tsx",
      "app/dashboard/case-costing/compare/compare-client.tsx",
      "lib/case-costing/surgeon-comparison.ts",
      "lib/pdf/surgeon-scorecard-data.ts",
    ]) {
      expect(src(p)).not.toMatch(/(marginPct|avgMarginPct|marginPercent)\s*\?\?\s*0/)
    }
  })

  it("the Reports page shows no all-case margin dollars", () => {
    const reports = src("app/dashboard/case-costing/reports/reports-client.tsx")
    expect(reports).not.toContain("report.avgMargin)")
    expect(reports).not.toContain("d.totalMargin / d.cases")
    expect(reports).not.toContain("d.reimbursement - d.spend")
    expect(reports).toContain("avgMarginPerPricedCase(priced)")
    expect(reports).toContain("Margin · priced cases")
    const columns = src("components/facility/case-costing/report-surgeon-comparison-columns.tsx")
    expect(columns).toContain("accessorFn: (row) => row.avgMarginPerPricedCase ?? undefined")
    expect(columns).toContain('sortUndefined: "last"')
    const action = src("lib/actions/cases.ts")
    expect(action).not.toContain("(totalReimbursement - totalSpend) / totalCases")
  })

  it("the single-contract margin calculator does not divide all-case spend by priced reimbursement", () => {
    const calculator = src("lib/actions/payor-contracts.ts")
    expect(calculator).not.toContain("totalEstimatedReimbursement - totalSpend")
    expect(calculator).toContain("avgMarginPercent: margin.marginPct")
  })

  it("the vendor-switch margin improvement is coloured by its sign", () => {
    const compare = src("app/dashboard/case-costing/compare/compare-client.tsx")
    expect(compare).toContain("scenario.marginImprovement >= 0")
    expect(compare).toMatch(/scenario\.marginImprovement >= 0\s*\? "font-medium text-green-600[^"]*"\s*: "font-medium text-red-600/)
  })

  it("sorts and filters an unpriced surgeon as missing, not as 0%", () => {
    const columns = src("components/facility/case-costing/surgeon-scorecard-columns.tsx")
    expect(columns).toContain("accessorFn: (row) => row.avgMarginPct ?? undefined")
    expect(columns).toContain('sortUndefined: "last"')
  })
})
