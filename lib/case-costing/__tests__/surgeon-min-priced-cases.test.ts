import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { deriveSurgeons, type CaseForDerivation } from "@/lib/case-costing/surgeon-derivation"
import {
  aggregateSurgeonComparison,
  type SurgeonComparisonCase,
} from "@/lib/case-costing/surgeon-comparison"
import {
  MIN_PRICED_CASES_FOR_SURGEON_MARGIN,
  pricedCaseMargin,
  surgeonMarginWithheldNote,
} from "@/lib/case-costing/priced-margin"
import { computeFacilityAverages } from "@/lib/case-costing/facility-averages"
import {
  surgeonScorecardSummaryRows,
  surgeonScorecardTable,
} from "@/lib/pdf/surgeon-scorecard"
import type { SurgeonScorecardReportData } from "@/lib/pdf/surgeon-scorecard-data"

function cases(name: string, priced: number, unpriced: number): CaseForDerivation[] {
  const out: CaseForDerivation[] = []
  for (let i = 0; i < priced; i += 1) {
    out.push({
      surgeonName: name,
      primaryCptCode: "29881",
      totalSpend: 6_000,
      totalReimbursement: 1_000,
      reimbursementBasis: "linked",
      payorType: "commercial",
    })
  }
  for (let i = 0; i < unpriced; i += 1) {
    out.push({
      surgeonName: name,
      primaryCptCode: "29881",
      totalSpend: 500,
      totalReimbursement: 0,
      reimbursementBasis: "none",
      payorType: "commercial",
    })
  }
  return out
}

const all = [...cases("Fantry", 3, 32), ...cases("Dukas", 8, 22)]

describe("surgeon margin % needs 5 priced cases (x-surgeon-min-priced-cases)", () => {
  it("is a single named constant of 5", () => {
    expect(MIN_PRICED_CASES_FOR_SURGEON_MARGIN).toBe(5)
  })

  it("withholds the scorecard margin % below 5 priced cases and keeps the coverage", () => {
    const surgeons = deriveSurgeons({ cases: all })
    const fantry = surgeons.find((s) => s.name === "Fantry")!
    const dukas = surgeons.find((s) => s.name === "Dukas")!
    expect(fantry.pricedCaseCount).toBe(3)
    expect(fantry.avgMarginPct).toBeNull()
    expect(fantry.contractedMarginPct).toBeNull()
    expect(dukas.avgMarginPct).toBeCloseTo(-500, 6)
    expect(surgeonMarginWithheldNote(3)).toBe("3 priced cases · margin % shown from 5")
    expect(surgeonMarginWithheldNote(1)).toBe("1 priced case · margin % shown from 5")
    expect(surgeonMarginWithheldNote(0)).toBeNull()
    expect(surgeonMarginWithheldNote(5)).toBeNull()
  })

  it("withholds it on the Compare page too", () => {
    const rows = aggregateSurgeonComparison(
      all.map(
        (c): SurgeonComparisonCase => ({
          ...c,
          supplyCompliance: {
            totalSupplySpend: 0,
            onContractSpend: 0,
            offContractSpend: 0,
            compliancePercent: 0,
          },
        }),
      ),
      "29881",
    )
    expect(rows.find((r) => r.surgeonName === "Fantry")!.marginPercent).toBeNull()
    expect(rows.find((r) => r.surgeonName === "Fantry")!.avgMarginPerPricedCase).toBe(-5_000)
    expect(rows.find((r) => r.surgeonName === "Dukas")!.marginPercent).toBeCloseTo(-500, 6)
  })

  it("leaves the facility totals unchanged", () => {
    const averages = computeFacilityAverages({ cases: all })
    expect(averages.avgMarginPct).toBe(pricedCaseMargin(all).marginPct)
    expect(averages.pricedCaseCount).toBe(11)
  })

  it("prints '—' for a withheld surgeon in the scorecard PDF, and the facility margin as before", () => {
    const report: SurgeonScorecardReportData = {
      surgeonName: null,
      totalCases: all.length,
      totalSpend: all.reduce((s, c) => s + c.totalSpend, 0),
      totalReimbursement: all.reduce((s, c) => s + c.totalReimbursement, 0),
      avgCaseCost: 0,
      margin: pricedCaseMargin(all),
      surgeons: deriveSurgeons({ cases: all }),
    }
    const table = surgeonScorecardTable(report)
    const pctCol = table.head[0]!.indexOf("Margin %")
    const fantryRow = table.body.find((r) => r[0] === "Fantry")!
    const dukasRow = table.body.find((r) => r[0] === "Dukas")!
    expect(fantryRow[pctCol]).toBe("—")
    expect(dukasRow[pctCol]).toBe("-500.0%")
    const summary = surgeonScorecardSummaryRows(report)
    expect(summary.find((r) => r[0] === "Margin % (priced cases)")![1]).toBe(
      `${pricedCaseMargin(all).marginPct!.toFixed(1)}%`,
    )
  })

  it("prints '—' and the withheld note in a single-surgeon PDF summary below 5 priced cases", () => {
    const fantryCases = cases("Fantry", 3, 32)
    const report: SurgeonScorecardReportData = {
      surgeonName: "Fantry",
      totalCases: fantryCases.length,
      totalSpend: 0,
      totalReimbursement: 0,
      avgCaseCost: 0,
      margin: pricedCaseMargin(fantryCases),
      surgeons: deriveSurgeons({ cases: fantryCases }),
    }
    const summary = surgeonScorecardSummaryRows(report)
    expect(summary.find((r) => r[0] === "Margin % (priced cases)")![1]).toBe(
      "— (3 priced cases · margin % shown from 5)",
    )
  })

  it("the scorecard and Compare surfaces print the withheld note", () => {
    for (const file of [
      "components/facility/case-costing/surgeon-scorecard-columns.tsx",
      "app/dashboard/case-costing/compare/compare-client.tsx",
    ]) {
      const src = readFileSync(join(process.cwd(), file), "utf8")
      expect(src).toContain("surgeonMarginWithheldNote(")
    }
  })
})

describe("Average OR time tile (s3-surgeon-score / g-fb-cc-fin-avg-or-time)", () => {
  it("is gone from the Financial tab", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/case-costing/financial-tab.tsx"),
      "utf8",
    )
    expect(src).not.toContain("OR time")
    expect(src).not.toContain("avgTimeInOrMinutes")
  })
})
