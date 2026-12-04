import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  casesShownLabel,
  payorClassesSeenLabel,
  savingsOverCasesLabel,
} from "@/lib/case-costing/case-costing-labels"
import {
  complianceBand,
  complianceBadgeVariant,
  LOW_COMPLIANCE_THRESHOLD,
} from "@/lib/case-costing/compliance"
import { vendorSwitchScenario } from "@/lib/case-costing/surgeon-comparison"

const src = (file: string) => readFileSync(join(process.cwd(), file), "utf8")

describe("case-costing labels say what the number is (x-case-costing-labels)", () => {
  it("names payor classes seen instead of 'x/y commercial'", () => {
    expect(payorClassesSeenLabel(1, 5)).toBe("5 payor classes seen · 1 commercial or private")
    expect(payorClassesSeenLabel(1, 1)).toBe("1 payor class seen · 1 commercial or private")
    const cols = src("components/facility/case-costing/surgeon-scorecard-columns.tsx")
    expect(cols).toContain("payorClassesSeenLabel(")
    expect(cols).not.toMatch(/\} commercial\n/)
  })

  it("calls the vendor-switch figure savings over the cases in the data, not annual", () => {
    expect(savingsOverCasesLabel(12)).toBe("Savings over the cases in this data (12 cases):")
    const s = vendorSwitchScenario(
      { avgSpendPerCase: 3_000, totalCases: 12, marginPercent: null },
      { avgSpendPerCase: 2_000, marginPercent: null },
    )
    expect(s.savingsOverCases).toBe(12_000)
    const compare = src("app/dashboard/case-costing/compare/compare-client.tsx")
    expect(compare).not.toContain("Annual Savings")
    expect(compare).toContain("savingsOverCasesLabel(surgeon.totalCases)")
  })

  it("says how many cases the Cases tab shows when the list is capped", () => {
    expect(casesShownLabel(500, 674)).toBe("Showing 500 of 674 cases, most recent first")
    expect(casesShownLabel(120, 120)).toBeNull()
    expect(src("components/facility/case-costing/cases-list-tab.tsx")).toContain(
      "casesShownLabel(rows.length, totalCount)",
    )
  })

  it("removes the Surgeon Comparison 'Trend' column and the cost-distribution chart", () => {
    const cols = src("components/facility/case-costing/report-surgeon-comparison-columns.tsx")
    expect(cols).not.toContain('id: "trend"')
    expect(cols).not.toContain('header: "Trend"')
    expect(
      existsSync(join(process.cwd(), "components/facility/case-costing/cost-distribution-chart.tsx")),
    ).toBe(false)
    expect(src("app/dashboard/case-costing/reports/reports-client.tsx")).not.toContain(
      "CostDistributionChart",
    )
  })

  it("measures the Cases list per-case compliance by supply count, unweighted", () => {
    const text = src("components/facility/case-costing/cases-list-tab.tsx")
    expect(text).not.toContain("caseSupplyCompliance(")
    expect(text).toContain("(onContractCount / supplyCount) * 100")
  })

  it("colours Compare compliance with its own 90% band", () => {
    const text = src("app/dashboard/case-costing/compare/compare-client.tsx")
    expect(text).toContain("surgeon.contractComplianceRate >= 90")
    expect(text).not.toContain("complianceBadgeVariant(")
  })

  it("colours compliance with one 80/50 threshold everywhere else", () => {
    expect(LOW_COMPLIANCE_THRESHOLD).toBe(80)
    expect(complianceBadgeVariant(85)).toBe("default")
    expect(complianceBadgeVariant(80)).toBe("default")
    expect(complianceBadgeVariant(79.9)).toBe("secondary")
    expect(complianceBadgeVariant(50)).toBe("secondary")
    expect(complianceBadgeVariant(49)).toBe("destructive")
    expect(complianceBand(80)).toBe("good")
    expect(complianceBand(50)).toBe("fair")
    expect(complianceBand(49.9)).toBe("poor")
    for (const file of [
      "components/facility/case-costing/case-list-columns.tsx",
      "components/facility/case-costing/compliance-columns.tsx",
      "components/facility/case-costing/report-surgeon-comparison-columns.tsx",
      "components/facility/case-costing/report-rebate-contribution-columns.tsx",
      "components/facility/case-costing/surgeon-vendor-spend-report.tsx",
    ]) {
      const text = src(file)
      expect(text).toContain("complianceBadgeVariant(")
      expect(text).not.toMatch(/>= ?(90|80|50)\b/)
    }
    for (const file of [
      "components/facility/case-costing/case-costing-hero.tsx",
      "components/facility/case-costing/compliance-tab.tsx",
    ]) {
      const text = src(file)
      expect(text).toContain("complianceBand(")
      expect(text).not.toMatch(/>= ?(80|50)\b/)
    }
  })
})
