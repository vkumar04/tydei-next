import { describe, it, expect, vi } from "vitest"

const supply = (isOnContract: boolean, extendedCost: number, contractId: string | null) => ({
  id: `s-${isOnContract}-${extendedCost}`,
  vendorItemNo: "SKU",
  isOnContract,
  contractId,
  extendedCost,
  quantity: 1,
})

const base = {
  facilityId: "fac-1",
  payorClass: null,
  payorContractId: null,
  totalReimbursement: 0,
  complianceStatus: "pending",
}

const CASES = [
  {
    ...base,
    id: "case-1",
    caseNumber: "C-1",
    surgeonName: "Dr. A",
    primaryCptCode: "27447",
    totalSpend: 1000,
    dateOfSurgery: new Date("2026-03-01"),
    procedures: [{ id: "p1", cptCode: "27447" }],
    supplies: [supply(true, 600, "k-1"), supply(false, 400, null)],
  },
  {
    ...base,
    id: "case-2",
    caseNumber: "C-2",
    surgeonName: "Dr. A",
    primaryCptCode: "27447",
    totalSpend: 3000,
    dateOfSurgery: new Date("2026-03-05"),
    procedures: [{ id: "p2", cptCode: "27447" }],
    supplies: [supply(true, 2700, "k-1"), supply(false, 300, null)],
  },
  {
    ...base,
    id: "case-3",
    caseNumber: "C-3",
    surgeonName: "Dr. B",
    primaryCptCode: "27447",
    totalSpend: 500,
    dateOfSurgery: new Date("2026-04-01"),
    procedures: [{ id: "p3", cptCode: "27447" }],
    supplies: [supply(false, 1000, null)],
  },
  {
    ...base,
    id: "case-4",
    caseNumber: "C-4",
    surgeonName: null,
    primaryCptCode: "27447",
    totalSpend: 0,
    dateOfSurgery: new Date("2026-04-02"),
    procedures: [{ id: "p4", cptCode: "27447" }],
    supplies: [],
  },
]

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(async () => CASES),
      count: vi.fn(async () => CASES.length),
    },
    payorContract: { findMany: vi.fn(async () => []) },
    contract: { findMany: vi.fn(async () => [{ id: "k-1" }]) },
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

import { getCases } from "@/lib/actions/cases"
import { getFacilityCaseCompliance } from "@/lib/actions/case-costing/compliance"
import { getSurgeonRebateContribution } from "@/lib/actions/case-costing/surgeon-rebate-contribution"
import { aggregateSurgeonComparison } from "@/lib/case-costing/surgeon-comparison"
import {
  summarizeFacilityCompliance,
  supplyCompliancePercent,
} from "@/lib/case-costing/compliance"

describe("per-surgeon contract compliance", () => {
  it("gives each case the hero's on-contract supply spend share", async () => {
    const { cases } = await getCases({ pageSize: 100 })
    const hero = await getFacilityCaseCompliance()
    for (const row of cases) {
      const heroCase = hero.perCase.find((c) => c.caseId === row.id)!
      expect(row.supplyCompliance.onContractSpend).toBe(heroCase.onContractSpend)
      expect(row.supplyCompliance.totalSupplySpend).toBe(heroCase.totalSupplySpend)
      expect(row.supplyCompliance.compliancePercent).toBe(heroCase.compliancePercent)
    }
  })

  it("sums over surgeons to the facility figure", async () => {
    const { cases } = await getCases({ pageSize: 100 })
    const hero = await getFacilityCaseCompliance()
    const bySurgeon = new Map<string, typeof cases>()
    for (const c of cases) {
      const key = c.surgeonName ?? "Unknown"
      bySurgeon.set(key, [...(bySurgeon.get(key) ?? []), c])
    }
    const summaries = [...bySurgeon.values()].map((list) =>
      summarizeFacilityCompliance(list.map((c) => c.supplyCompliance)),
    )
    const onContract = summaries.reduce((s, r) => s + r.onContractSpend, 0)
    const total = summaries.reduce((s, r) => s + r.totalSupplySpend, 0)
    expect(onContract).toBe(hero.summary.onContractSpend)
    expect(total).toBe(hero.summary.totalSupplySpend)
    expect((onContract / total) * 100).toBeCloseTo(hero.summary.compliancePercent, 9)
    expect(hero.summary.compliancePercent).toBeCloseTo((3300 / 5000) * 100, 9)
  })

  it("Surgeon Comparison, Compare and Rebate Contribution agree per surgeon", async () => {
    const { cases } = await getCases({ pageSize: 100 })
    const compare = aggregateSurgeonComparison(cases, "27447")
    const rebates = await getSurgeonRebateContribution()
    const expected = new Map([
      ["Dr. A", (3300 / 4000) * 100],
      ["Dr. B", 0],
    ])
    for (const [name, pct] of expected) {
      const list = cases.filter((c) => c.surgeonName === name)
      expect(supplyCompliancePercent(list.map((c) => c.supplyCompliance))).toBeCloseTo(pct, 9)
      expect(compare.find((r) => r.surgeonName === name)!.contractComplianceRate).toBeCloseTo(pct, 9)
      expect(rebates.find((r) => r.name === name)!.complianceRate).toBeCloseTo(pct, 9)
    }
  })

  it("shows no rate, not 0%, for a surgeon with no supply spend", async () => {
    const { cases } = await getCases({ pageSize: 100 })
    const compare = aggregateSurgeonComparison(cases, "27447")
    const rebates = await getSurgeonRebateContribution()
    expect(compare.find((r) => r.surgeonName === "Unknown Surgeon")!.contractComplianceRate).toBeNull()
    expect(rebates.find((r) => r.name === "Unknown")!.complianceRate).toBeNull()
  })

  it("never reads the stored case complianceStatus", async () => {
    expect(CASES.every((c) => c.complianceStatus === "pending")).toBe(true)
    const { cases } = await getCases({ pageSize: 100 })
    const compare = aggregateSurgeonComparison(cases, "27447")
    expect(compare.find((r) => r.surgeonName === "Dr. A")!.contractComplianceRate).toBeGreaterThan(0)
  })
})
