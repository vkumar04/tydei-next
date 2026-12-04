import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { deriveSurgeons, type CaseForDerivation } from "@/lib/case-costing/surgeon-derivation"
import {
  aggregateSurgeonComparison,
  type SurgeonComparisonCase,
} from "@/lib/case-costing/surgeon-comparison"
import { pricedCaseMargin } from "@/lib/case-costing/priced-margin"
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

describe("surgeon margin % is shown for any priced case (r5-rule-surgeon-min-priced-cases reverted)", () => {
  it("has no minimum priced-case count", async () => {
    const mod: Record<string, unknown> = await import("@/lib/case-costing/priced-margin")
    expect(mod.MIN_PRICED_CASES_FOR_SURGEON_MARGIN).toBeUndefined()
    expect(mod.surgeonMarginWithheldNote).toBeUndefined()
  })

  it("shows the scorecard margin % from a single priced case and keeps the coverage", () => {
    const surgeons = deriveSurgeons({ cases: [...all, ...cases("Solo", 1, 4)] })
    const fantry = surgeons.find((s) => s.name === "Fantry")!
    const dukas = surgeons.find((s) => s.name === "Dukas")!
    const solo = surgeons.find((s) => s.name === "Solo")!
    expect(fantry.pricedCaseCount).toBe(3)
    expect(fantry.avgMarginPct).toBeCloseTo(-500, 6)
    expect(dukas.avgMarginPct).toBeCloseTo(-500, 6)
    expect(solo.pricedCaseCount).toBe(1)
    expect(solo.avgMarginPct).toBeCloseTo(-500, 6)
  })

  it("leaves the margin blank only when nothing is priced", () => {
    const surgeons = deriveSurgeons({ cases: cases("None", 0, 3) })
    expect(surgeons[0]!.avgMarginPct).toBeNull()
  })

  it("shows it on the Compare page too", () => {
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
    expect(rows.find((r) => r.surgeonName === "Fantry")!.marginPercent).toBeCloseTo(-500, 6)
    expect(rows.find((r) => r.surgeonName === "Fantry")!.avgMarginPerPricedCase).toBe(-5_000)
    expect(rows.find((r) => r.surgeonName === "Dukas")!.marginPercent).toBeCloseTo(-500, 6)
  })

  it("leaves the facility totals unchanged", () => {
    const averages = computeFacilityAverages({ cases: all })
    expect(averages.avgMarginPct).toBe(pricedCaseMargin(all).marginPct)
    expect(averages.pricedCaseCount).toBe(11)
  })

  it("prints every priced surgeon's margin % in the scorecard PDF", () => {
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
    expect(table.body.find((r) => r[0] === "Fantry")![pctCol]).toBe("-500.0%")
    expect(table.body.find((r) => r[0] === "Dukas")![pctCol]).toBe("-500.0%")
    const summary = surgeonScorecardSummaryRows(report)
    expect(summary.find((r) => r[0] === "Margin % (priced cases)")![1]).toBe(
      `${pricedCaseMargin(all).marginPct!.toFixed(1)}%`,
    )
  })

  it("prints the margin % in a single-surgeon PDF summary with 3 priced cases", () => {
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
    expect(summary.find((r) => r[0] === "Margin % (priced cases)")![1]).toBe("-500.0%")
  })

  it("no surface prints a withheld note", () => {
    for (const file of [
      "components/facility/case-costing/surgeon-scorecard-columns.tsx",
      "app/dashboard/case-costing/compare/compare-client.tsx",
      "lib/pdf/surgeon-scorecard.ts",
    ]) {
      const src = readFileSync(join(process.cwd(), file), "utf8")
      expect(src).not.toContain("surgeonMarginWithheldNote(")
    }
  })
})

describe("Average OR time tile (s3-surgeon-score / g-fb-cc-fin-avg-or-time)", () => {
  it("is on the Financial tab", () => {
    const src = readFileSync(
      join(process.cwd(), "components/facility/case-costing/financial-tab.tsx"),
      "utf8",
    )
    expect(src).toContain("Avg OR time")
    expect(src).toContain("avgTimeInOrMinutes")
  })

  it("averages the OR time of the cases that carry one", () => {
    const averages = computeFacilityAverages({
      cases: [
        { totalSpend: 1, totalReimbursement: 0, reimbursementBasis: "none", timeInOrMinutes: 60 },
        { totalSpend: 1, totalReimbursement: 0, reimbursementBasis: "none", timeInOrMinutes: 90 },
        { totalSpend: 1, totalReimbursement: 0, reimbursementBasis: "none", timeInOrMinutes: null },
      ],
    })
    expect(averages.avgTimeInOrMinutes).toBe(75)
    expect(computeFacilityAverages({ cases: [] }).avgTimeInOrMinutes).toBeNull()
  })
})
