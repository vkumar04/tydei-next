import { describe, it, expect, vi } from "vitest"

const PAYOR_CONTRACTS = [
  {
    id: "pc-anthem",
    payorName: "Anthem, Inc. dba Anthem Blue Cross and Blue Shield",
    payorType: "commercial",
    status: "active",
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2026-12-31"),
    cptRates: [{ cptCode: "27447", rate: 10000 }],
  },
  {
    id: "pc-aetna",
    payorName: "Aetna",
    payorType: "commercial",
    status: "active",
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2026-12-31"),
    cptRates: [{ cptCode: "27447", rate: 12000 }],
  },
  {
    id: "pc-ma",
    payorName: "Aetna Medicare Advantage",
    payorType: "medicare_advantage",
    status: "active",
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2026-12-31"),
    cptRates: [{ cptCode: "27447", rate: 7000 }],
  },
]

const SURGERY = new Date("2026-03-01")

const CASES: Array<{ payorClass: string | null; stored: number; expected: number }> = [
  { payorClass: "Anthem BCBS", stored: 0, expected: 10000 },
  { payorClass: "Aetna PPO", stored: 0, expected: 12000 },
  { payorClass: "Cigna", stored: 0, expected: 12000 },
  { payorClass: "Aetna Medicare", stored: 0, expected: 7000 },
  { payorClass: "Medicare", stored: 0, expected: 0 },
  { payorClass: "Medicaid", stored: 0, expected: 0 },
  { payorClass: "Self-Pay", stored: 0, expected: 0 },
  { payorClass: "Self-Pay", stored: 3000, expected: 3000 },
  { payorClass: "Workers Comp", stored: 0, expected: 0 },
  { payorClass: "Tricare", stored: 0, expected: 0 },
  { payorClass: null, stored: 0, expected: 0 },
]

const caseRows = CASES.map((c, i) => ({
  id: `case-${i}`,
  caseNumber: `C-${i}`,
  facilityId: "fac-1",
  surgeonName: "Dr. A",
  primaryCptCode: "27447",
  payorClass: c.payorClass,
  totalSpend: 1000,
  totalReimbursement: c.stored,
  dateOfSurgery: SURGERY,
  complianceStatus: "compliant",
  supplies: [],
  procedures: [{ id: `p-${i}`, cptCode: "27447" }],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: { findMany: vi.fn(async () => caseRows) },
    payorContract: { findMany: vi.fn(async () => PAYOR_CONTRACTS) },
    contract: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))
vi.mock("@/lib/actions/case-costing/supply-rebate-rules", () => ({
  buildSupplyRebateRuleMap: vi.fn(async () => new Map()),
}))

import { getCasesForFacility } from "@/lib/actions/case-costing/cases-list"
import { getTrueMarginReport } from "@/lib/actions/case-costing/true-margin"
import { getFacilityAveragesForFacility } from "@/lib/actions/case-costing/surgeons"

const expectedTotal = CASES.reduce((s, c) => s + c.expected, 0)

describe("case reimbursement is payor-filtered the same way on every surface", () => {
  it("the case list prices each mixed-payor case by its payor", async () => {
    const rows = await getCasesForFacility()
    expect(rows.map((r) => r.totalReimbursement)).toEqual(CASES.map((c) => c.expected))
  })

  it("true margin revenue sums to the same total", async () => {
    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
    })
    expect(report.summary.totalRevenue).toBe(expectedTotal)
  })

  it("facility averages read the same total", async () => {
    const averages = await getFacilityAveragesForFacility()
    expect(averages.avgReimbursementPerCase * CASES.length).toBeCloseTo(expectedTotal, 6)
  })
})
