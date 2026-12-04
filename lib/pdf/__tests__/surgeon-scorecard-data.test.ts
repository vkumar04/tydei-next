import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

interface CaseRow {
  facilityId: string
  surgeonName: string | null
  primaryCptCode: string | null
  payorClass: string | null
  payorContractId: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: "stored"
}

let caseRows: CaseRow[] = []
let lastWhere: { facilityId: string; surgeonName?: string } | null = null

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(async ({ where }: { where: { facilityId: string; surgeonName?: string } }) => {
        lastWhere = where
        return caseRows
          .filter(
            (r) =>
              r.facilityId === where.facilityId &&
              (where.surgeonName === undefined || r.surgeonName === where.surgeonName),
          )
          .map((r) => ({ ...r, dateOfSurgery: new Date("2026-02-01"), procedures: [] }))
      }),
    },
    payorContract: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "user-1" } })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T) => x }))

import { loadSurgeonScorecardReportData } from "@/lib/pdf/surgeon-scorecard-data"
import { getSurgeonScorecardsForFacility } from "@/lib/actions/case-costing/surgeons"
import { pricedCaseMargin } from "@/lib/case-costing/priced-margin"

const caseRow = (
  surgeonName: string | null,
  totalSpend: number,
  totalReimbursement: number,
  facilityId = "fac-1",
): CaseRow => ({
  facilityId,
  surgeonName,
  primaryCptCode: "27698",
  payorClass: "Anthem BCBS",
  payorContractId: null,
  totalSpend,
  totalReimbursement,
  reimbursementBasis: "stored",
})

beforeEach(() => {
  lastWhere = null
  caseRows = [
    caseRow("Fantry, Amanda", 3_354.11, 451),
    caseRow("Fantry, Amanda", 2_702.82, 451),
    caseRow("Fantry, Amanda", 1_829.69, 451),
    ...Array.from({ length: 32 }, () => caseRow("Fantry, Amanda", 31_509.41 / 32, 0)),
    caseRow("Joyce, Michael", 1_000, 4_000),
    caseRow("Gabow, Andrew", 6_043, 0),
    caseRow(null, 250, 0),
    caseRow("Other Facility", 9_999, 99_999, "fac-2"),
  ]
})

describe("surgeon scorecard PDF data", () => {
  it("prints the same per-surgeon margin as the on-screen scorecard", async () => {
    const report = await loadSurgeonScorecardReportData("fac-1")
    const screen = await getSurgeonScorecardsForFacility()
    for (const s of screen) {
      const pdf = report.surgeons.find((r) => r.name === s.name)!
      expect(pdf.avgMarginPct).toBe(s.avgMarginPct)
      expect(pdf.pricedCaseCount).toBe(s.pricedCaseCount)
      expect(pdf.caseCount).toBe(s.caseCount)
      expect(pdf.totalReimbursement).toBe(s.totalReimbursement)
    }
  })

  it("measures Fantry on her 3 priced cases, with coverage", async () => {
    const report = await loadSurgeonScorecardReportData("fac-1", "Fantry, Amanda")
    expect(lastWhere).toEqual({ facilityId: "fac-1", surgeonName: "Fantry, Amanda" })
    const [fantry] = report.surgeons
    expect(report.surgeons).toHaveLength(1)
    expect(fantry!.caseCount).toBe(35)
    expect(fantry!.pricedCaseCount).toBe(3)
    expect(fantry!.totalSpend).toBeCloseTo(39_396.03, 2)
    expect(fantry!.avgMarginPct).toBeNull()
    expect(report.margin.marginPct).toBeCloseTo(((1_353 - 7_886.62) / 1_353) * 100, 6)
    expect(report.margin.marginPct).toBeCloseTo(-482.9, 1)
    expect(report.surgeonName).toBe("Fantry, Amanda")
    expect(report.margin.pricedCaseCount).toBe(3)
    expect(report.margin.caseCount).toBe(35)
  })

  it("has no margin for a surgeon with nothing priced", async () => {
    const report = await loadSurgeonScorecardReportData("fac-1")
    const gabow = report.surgeons.find((r) => r.name === "Gabow, Andrew")!
    expect(gabow.avgMarginPct).toBeNull()
    expect(gabow.pricedCaseCount).toBe(0)
  })

  it("summarises every case in scope through the canonical reducer", async () => {
    const report = await loadSurgeonScorecardReportData("fac-1")
    const inScope = caseRows.filter((r) => r.facilityId === "fac-1")
    expect(report.totalCases).toBe(inScope.length)
    expect(report.margin).toEqual(pricedCaseMargin(inScope))
    expect(report.surgeons.map((s) => s.name)).toContain("Unknown")
    expect(report.surgeons.map((s) => s.name)).not.toContain("Other Facility")
    expect(report.surgeons.reduce((n, s) => n + s.caseCount, 0)).toBe(report.totalCases)
  })

  it("the PDF renders these figures and no stored-aggregate margin", () => {
    const pdf = readFileSync(join(__dirname, "..", "surgeon-scorecard.ts"), "utf8")
    expect(pdf).toContain("loadSurgeonScorecardReportData(facilityId, surgeonName)")
    expect(pdf).not.toContain("_sum")
    expect(pdf).not.toContain("totalMargin")
  })
})

describe("the scorecard PDF shows estimated rows and columns only when something is estimated", () => {
  it("reads as before when every priced case is contracted", async () => {
    const { surgeonScorecardSummaryRows, surgeonScorecardTable } = await import(
      "@/lib/pdf/surgeon-scorecard"
    )
    const report = await loadSurgeonScorecardReportData("fac-1")
    expect(report.margin.split.estimatedCaseCount).toBe(0)
    expect(surgeonScorecardSummaryRows(report).map((r) => r[0])).toEqual([
      "Total Cases",
      "Total Spend",
      "Total Reimbursement",
      "Average Case Cost",
      "Priced Cases",
      "Margin (priced cases)",
      "Margin % (priced cases)",
      "Surgeons",
    ])
    const table = surgeonScorecardTable(report)
    expect(table.head).toEqual([
      ["Surgeon", "Cases", "Priced", "Spend", "Reimbursement", "Margin (priced)", "Margin %"],
    ])
    expect(table.body.every((row) => row.length === 7)).toBe(true)
    expect(JSON.stringify(surgeonScorecardSummaryRows(report))).not.toMatch(/estimated/i)
  })

  it("adds the contracted and estimated rows and columns when a case is estimated", async () => {
    const { surgeonScorecardSummaryRows, surgeonScorecardTable } = await import(
      "@/lib/pdf/surgeon-scorecard"
    )
    const report = await loadSurgeonScorecardReportData("fac-1")
    const split = {
      ...report.margin.split,
      contractedReimbursement: report.margin.split.contractedReimbursement - 676.5,
      estimatedReimbursement: 676.5,
      estimatedCaseCount: 1,
    }
    const estimated = { ...report, margin: { ...report.margin, split } }
    const labels = surgeonScorecardSummaryRows(estimated).map((r) => r[0])
    expect(labels).toContain("  Contracted")
    expect(labels).toContain("  Estimated (other payors' rates)")
    expect(labels).toContain("Margin % (contracted only)")
    const table = surgeonScorecardTable(estimated)
    expect(table.head[0]).toEqual([
      "Surgeon",
      "Cases",
      "Priced",
      "Est.",
      "Spend",
      "Reimbursement",
      "Of which est.",
      "Margin (priced)",
      "Margin %",
    ])
    expect(table.body.every((row) => row.length === 9)).toBe(true)
  })
})
