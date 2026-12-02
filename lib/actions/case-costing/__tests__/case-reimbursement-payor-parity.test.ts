import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractFixture = {
  id: string
  payorName: string
  payorType: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  cptRates: Array<{ cptCode: string; rate: number }>
}

const state = vi.hoisted(() => ({
  contracts: [] as unknown[],
  cases: [] as unknown[],
}))

const PAYOR_CONTRACTS: ContractFixture[] = [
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
    case: { findMany: vi.fn(async () => state.cases) },
    payorContract: {
      findMany: vi.fn(async () => state.contracts),
      findFirst: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          (state.contracts as ContractFixture[]).find((c) => c.id === where.id) ?? null,
      ),
    },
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
import { getPayorContractMarginSummary } from "@/lib/actions/case-costing/payor-margin"

const expectedTotal = CASES.reduce((s, c) => s + c.expected, 0)

describe("case reimbursement is payor-filtered the same way on every surface", () => {
  beforeEach(() => {
    state.contracts = PAYOR_CONTRACTS
    state.cases = caseRows
  })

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

describe("a contract with no CPT rates still claims its payor's cases", () => {
  const anthem: ContractFixture = {
    id: "pc-anthem",
    payorName: "Anthem",
    payorType: "commercial",
    status: "active",
    effectiveDate: new Date("2025-01-01"),
    expirationDate: new Date("2026-12-31"),
    cptRates: [{ cptCode: "27447", rate: 10000 }],
  }
  const aetnaEmpty: ContractFixture = {
    ...anthem,
    id: "pc-aetna",
    payorName: "Aetna",
    cptRates: [],
  }

  beforeEach(() => {
    state.contracts = [anthem, aetnaEmpty]
    state.cases = [
      { ...caseRows[0]!, id: "aetna-case", payorClass: "Aetna" },
      { ...caseRows[0]!, id: "anthem-case", payorClass: "Anthem" },
    ]
  })

  it("facility-wide pricing gives the Aetna case $0 instead of pooling Anthem's rate", async () => {
    const rows = await getCasesForFacility()
    expect(rows.map((r) => [r.id, r.totalReimbursement])).toEqual([
      ["aetna-case", 0],
      ["anthem-case", 10000],
    ])
  })

  it("Anthem's single-contract margin agrees: only the Anthem case counts", async () => {
    const summary = await getPayorContractMarginSummary("pc-anthem")
    expect(summary).toMatchObject({ totalCases: 1, cptMatched: 1, estReimbursement: 10000 })
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect(aetna).toMatchObject({ totalCases: 1, cptMatched: 0, estReimbursement: 0 })
  })
})
