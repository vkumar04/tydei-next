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

const CASES: Array<{
  payorClass: string | null
  stored: number
  expected: number
  link?: string
}> = [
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
  { payorClass: "Anthem BCBS", stored: 0, expected: 12000, link: "pc-aetna" },
  { payorClass: "Commercial", stored: 0, expected: 10000, link: "pc-anthem" },
  { payorClass: null, stored: 0, expected: 10000, link: "pc-anthem" },
  { payorClass: "Self-Pay", stored: 0, expected: 12000, link: "pc-aetna" },
  { payorClass: "Medicare", stored: 0, expected: 7000, link: "pc-ma" },
  { payorClass: "Aetna PPO", stored: 0, expected: 12000, link: "pc-other-facility" },
  { payorClass: "Medicare", stored: 0, expected: 0, link: "pc-other-facility" },
  { payorClass: "Self-Pay", stored: 3000, expected: 3000, link: "pc-aetna" },
]

const caseRows = CASES.map((c, i) => ({
  id: `case-${i}`,
  caseNumber: `C-${i}`,
  facilityId: "fac-1",
  surgeonName: "Dr. A",
  primaryCptCode: "27447",
  payorClass: c.payorClass,
  payorContractId: c.link ?? null,
  totalSpend: 1000,
  totalReimbursement: c.stored,
  dateOfSurgery: SURGERY,
  complianceStatus: "compliant",
  supplies: [],
  procedures: [{ id: `p-${i}`, cptCode: "27447" }],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(async () => state.cases),
      count: vi.fn(async () => state.cases.length),
    },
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
import { calculatePayorMargins } from "@/lib/actions/payor-contracts"
import { getCases, getCaseCostingReportData } from "@/lib/actions/cases"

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
    expect((averages.avgReimbursementPerPricedCase ?? 0) * averages.pricedCaseCount).toBeCloseTo(
      expectedTotal,
      6,
    )
  })

  it("the paged case list and the costing report read the same numbers", async () => {
    const page = await getCases({ pageSize: CASES.length })
    expect(page.cases.map((r) => r.totalReimbursement)).toEqual(CASES.map((c) => c.expected))
    const report = await getCaseCostingReportData({})
    expect(report.totalReimbursement).toBe(expectedTotal)
  })
})

describe("a case linked to a payor contract belongs to that contract on every surface", () => {
  const linkedRows = [
    { ...caseRows[0]!, id: "anthem-unlinked", payorClass: "Anthem BCBS", payorContractId: null },
    { ...caseRows[0]!, id: "anthem-linked-aetna", payorClass: "Anthem BCBS", payorContractId: "pc-aetna" },
    { ...caseRows[0]!, id: "blank-linked-anthem", payorClass: null, payorContractId: "pc-anthem" },
    { ...caseRows[0]!, id: "generic-linked-ma", payorClass: "Commercial", payorContractId: "pc-ma" },
    { ...caseRows[0]!, id: "aetna-stale-link", payorClass: "Aetna PPO", payorContractId: "pc-gone" },
  ]

  beforeEach(() => {
    state.contracts = PAYOR_CONTRACTS
    state.cases = linkedRows
  })

  it("facility-wide pricing uses the linked contract's rate", async () => {
    const rows = await getCasesForFacility()
    expect(rows.map((r) => [r.id, r.totalReimbursement])).toEqual([
      ["anthem-unlinked", 10000],
      ["anthem-linked-aetna", 12000],
      ["blank-linked-anthem", 10000],
      ["generic-linked-ma", 7000],
      ["aetna-stale-link", 12000],
    ])
  })

  it("each single-contract summary counts only its own linked cases", async () => {
    const anthem = await getPayorContractMarginSummary("pc-anthem")
    expect(anthem).toMatchObject({ totalCases: 2, cptMatched: 2, estReimbursement: 20000 })
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect(aetna).toMatchObject({ totalCases: 2, cptMatched: 2, estReimbursement: 24000 })
    const ma = await getPayorContractMarginSummary("pc-ma")
    expect(ma).toMatchObject({ totalCases: 1, cptMatched: 1, estReimbursement: 7000 })
  })

  it("the payor margin calculator agrees with the summaries and the facility total", async () => {
    const totals = await Promise.all(
      ["pc-anthem", "pc-aetna", "pc-ma"].map((payorContractId) =>
        calculatePayorMargins({ payorContractId }),
      ),
    )
    expect(totals.map((t) => [t.totalCases, t.totalEstimatedReimbursement])).toEqual([
      [2, 20000],
      [2, 24000],
      [1, 7000],
    ])
    const facilityWide = await getCasesForFacility()
    expect(totals.reduce((s, t) => s + t.totalEstimatedReimbursement, 0)).toBe(
      facilityWide.reduce((s, r) => s + r.totalReimbursement, 0),
    )
  })
})

describe("the two single-contract surfaces price a contract's cases the same way", () => {
  const rows = [
    { ...caseRows[0]!, id: "primary-rate", payorClass: "Aetna PPO" },
    {
      ...caseRows[0]!,
      id: "procedure-only-rate",
      payorClass: "Aetna PPO",
      primaryCptCode: "99999",
      procedures: [{ id: "p-a", cptCode: "99999" }, { id: "p-b", cptCode: "27447" }],
    },
    {
      ...caseRows[0]!,
      id: "no-primary",
      payorClass: "Aetna",
      primaryCptCode: null,
      procedures: [{ id: "p-c", cptCode: "27447" }],
    },
    { ...caseRows[0]!, id: "stored-below-rate", payorClass: "Aetna PPO", totalReimbursement: 5000 },
    {
      ...caseRows[0]!,
      id: "stored-no-cpt",
      payorClass: "Aetna PPO",
      primaryCptCode: "99999",
      procedures: [],
      totalReimbursement: 2500,
    },
    {
      ...caseRows[0]!,
      id: "stored-out-of-term",
      payorClass: "Aetna PPO",
      dateOfSurgery: new Date("2027-06-01"),
      totalReimbursement: 800,
    },
    { ...caseRows[0]!, id: "out-of-term", payorClass: "Aetna PPO", dateOfSurgery: new Date("2027-06-01") },
    { ...caseRows[0]!, id: "unpriced-cpt", payorClass: "Aetna PPO", primaryCptCode: "99999", procedures: [] },
    { ...caseRows[0]!, id: "linked-in", payorClass: "Anthem BCBS", payorContractId: "pc-aetna" },
    { ...caseRows[0]!, id: "linked-out", payorClass: "Aetna PPO", payorContractId: "pc-anthem" },
    { ...caseRows[0]!, id: "self-pay-stored", payorClass: "Self-Pay", totalReimbursement: 3000 },
  ]
  const aetnaExpected = 12000 + 12000 + 12000 + 5000 + 2500 + 800 + 12000
  const anthemExpected = 10000

  beforeEach(() => {
    state.contracts = PAYOR_CONTRACTS
    state.cases = rows
  })

  it("the margin card and the margin calculator report the same matched count and total", async () => {
    for (const [payorContractId, cases, matched, total] of [
      ["pc-aetna", 9, 7, aetnaExpected],
      ["pc-anthem", 1, 1, anthemExpected],
      ["pc-ma", 0, 0, 0],
    ] as const) {
      const card = await getPayorContractMarginSummary(payorContractId)
      const calc = await calculatePayorMargins({ payorContractId })
      expect(
        [card?.totalCases, card?.cptMatched, card?.estReimbursement],
        `${payorContractId} card`,
      ).toEqual([cases, matched, total])
      expect(
        [calc.totalCases, calc.matchedCases, calc.totalEstimatedReimbursement],
        `${payorContractId} calculator`,
      ).toEqual([cases, matched, total])
    }
  })

  it("a stored reimbursement wins over the contract rate on both, as it does facility-wide", async () => {
    const calc = await calculatePayorMargins({ payorContractId: "pc-aetna" })
    const byId = new Map(calc.caseMargins.map((c) => [c.caseId, c.estimatedReimbursement]))
    expect(byId.get("stored-below-rate")).toBe(5000)
    expect(byId.get("stored-no-cpt")).toBe(2500)
    expect(byId.get("stored-out-of-term")).toBe(800)
    const facilityWide = new Map(
      (await getCasesForFacility()).map((r) => [r.id, r.totalReimbursement]),
    )
    expect([...byId.keys()].map((id) => [id, facilityWide.get(id)])).toEqual([...byId])
  })

  it("single-contract totals add up to the facility-wide total, less the cases no contract claims", async () => {
    const facilityWide = await getCasesForFacility()
    const facilityTotal = facilityWide.reduce((s, r) => s + r.totalReimbursement, 0)
    expect(facilityTotal).toBe(aetnaExpected + anthemExpected + 3000)
    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2027-12-31",
    })
    expect(report.summary.totalRevenue).toBe(facilityTotal)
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
