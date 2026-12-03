import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pricedCaseMargin } from "@/lib/case-costing/priced-margin"

interface CaseRow {
  facilityId: string
  surgeonName: string | null
  primaryCptCode: string | null
  payorClass: string | null
  totalSpend: number
  totalReimbursement: number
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
})

beforeEach(() => {
  caseRows = [
    caseRow("Fantry, Amanda", 231.01, 676.5),
    caseRow("Fantry, Amanda", 204.65, 676.5),
    ...Array.from({ length: 33 }, () => caseRow("Fantry, Amanda", 38_960.37 / 33, 0)),
    caseRow("Joyce, Michael", 1_000, 4_000),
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
    expect(fantry.pricedSpend).toBeCloseTo(435.66, 2)
    expect(fantry.avgMarginPct).toBeCloseTo(((1_353 - 435.66) / 1_353) * 100, 6)
    expect(fantry.avgMarginPct).toBeGreaterThan(0)
  })

  it("matches the canonical priced-margin reducer per surgeon", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    for (const s of surgeons) {
      const expected = pricedCaseMargin(caseRows.filter((r) => r.surgeonName === s.name))
      expect(s.pricedCaseCount).toBe(expected.pricedCaseCount)
      expect(s.avgMarginPct).toBeCloseTo(expected.marginPct ?? 0, 9)
    }
  })

  it("reports no priced cases instead of a margin for a surgeon with no reimbursement", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    const gabow = surgeons.find((s) => s.name === "Gabow, Andrew")!
    expect(gabow.pricedCaseCount).toBe(0)
    expect(gabow.avgMarginPct).toBe(0)
  })

  it("leaves a fully priced surgeon's margin unchanged", async () => {
    const surgeons = await getSurgeonScorecardsForFacility()
    const joyce = surgeons.find((s) => s.name === "Joyce, Michael")!
    expect(joyce.pricedCaseCount).toBe(1)
    expect(joyce.avgMarginPct).toBeCloseTo(75, 9)
  })
})

describe("facility average margin % uses the same priced-case basis", () => {
  it("equals the canonical priced-margin reducer over the facility's cases", async () => {
    const averages = await getFacilityAveragesForFacility()
    const expected = pricedCaseMargin(caseRows)
    expect(averages.caseCount).toBe(37)
    expect(averages.pricedCaseCount).toBe(3)
    expect(averages.avgMarginPct).toBeCloseTo(expected.marginPct!, 9)
    expect(averages.avgMarginPct).toBeCloseTo(((5_353 - 1_435.66) / 5_353) * 100, 6)
    expect(averages.avgCaseCost).toBeCloseTo((39_396.03 + 1_000 + 6_043) / 37, 6)
  })
})

describe("margin % surfaces share the priced-margin reducer", () => {
  const src = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8")

  it.each([
    "lib/actions/case-costing/surgeons.ts",
    "lib/actions/case-costing/true-margin.ts",
    "app/dashboard/case-costing/compare/compare-client.tsx",
  ])("%s", (p) => {
    expect(src(p)).toContain("pricedCaseMargin(")
  })

  it("shows priced coverage next to the surgeon margin and hides the percent when nothing is priced", () => {
    const columns = src("components/facility/case-costing/surgeon-scorecard-columns.tsx")
    expect(columns).toContain('s.pricedCaseCount > 0 ? formatPercent(s.avgMarginPct) : "—"')
    expect(columns).toContain("pricedCoverageLabel(s.pricedCaseCount, s.caseCount)")
  })
})
