import { describe, it, expect, vi } from "vitest"

const supply = (isOnContract: boolean, extendedCost: number) => ({
  vendorItemNo: "SKU",
  isOnContract,
  extendedCost,
})

const CASES = [
  {
    id: "case-1",
    caseNumber: "C-1",
    facilityId: "fac-1",
    surgeonName: "Dr. A",
    primaryCptCode: "27447",
    payorClass: null,
    payorContractId: null,
    totalSpend: 1000,
    totalReimbursement: 0,
    dateOfSurgery: new Date("2026-03-01"),
    complianceStatus: "pending",
    procedures: [{ cptCode: "27447" }],
    supplies: [supply(true, 600), supply(false, 400)],
  },
  {
    id: "case-2",
    caseNumber: "C-2",
    facilityId: "fac-1",
    surgeonName: "Dr. B",
    primaryCptCode: "29881",
    payorClass: null,
    payorContractId: null,
    totalSpend: 500,
    totalReimbursement: 0,
    dateOfSurgery: new Date("2026-04-01"),
    complianceStatus: "pending",
    procedures: [{ cptCode: "29881" }],
    supplies: [supply(false, 1000)],
  },
]

vi.mock("@/lib/db", () => ({
  prisma: {
    case: { findMany: vi.fn(async () => CASES) },
    payorContract: { findMany: vi.fn(async () => []) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))

import { getCaseCostingReportData } from "@/lib/actions/cases"
import { getFacilityCaseCompliance } from "@/lib/actions/case-costing/compliance"

describe("Reports Contract Compliance card", () => {
  it("shows the same on-contract supply spend share as the case-costing hero", async () => {
    const report = await getCaseCostingReportData({})
    const hero = await getFacilityCaseCompliance()
    expect(hero.summary.compliancePercent).toBeCloseTo(30, 6)
    expect(report.complianceRate).toBeCloseTo(hero.summary.compliancePercent, 6)
  })

  it("does not read the stored case complianceStatus", async () => {
    const report = await getCaseCostingReportData({})
    expect(CASES.every((c) => c.complianceStatus === "pending")).toBe(true)
    expect(report.complianceRate).toBeGreaterThan(0)
  })
})
