import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractFixture = {
  id: string
  payorName: string
  payorType: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  cptRates: Array<{ cptCode: string; rate: number; effectiveDate?: string }>
  multiProcedureRule?: unknown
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
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const row = (state.cases as Array<{ id: string }>).find((c) => c.id === where.id)
        if (!row) throw new Error("No Case found")
        return row
      }),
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
    cOGRecord: { findMany: vi.fn(async () => []) },
    vendorCogRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: null }, _count: { _all: 0 } })),
    },
    facility: { findFirst: vi.fn(async () => ({ id: "fac-1", name: "Facility One" })) },
    connection: { findFirst: vi.fn(async () => ({ id: "conn-1" })) },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
  requireVendor: vi.fn(async () => ({
    vendor: { id: "vendor-1" },
    user: { id: "user-2" },
  })),
}))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn(async () => ({
    vendor: { id: "vendor-1" },
    user: { id: "user-2" },
    divisionIds: undefined,
  })),
  callerVendorDivisionIds: vi.fn(async () => undefined),
  divisionScopeWhere: vi.fn(async () => ({})),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => {}) }))
vi.mock("@/lib/actions/case-costing/supply-rebate-rules", () => ({
  buildSupplyRebateRuleMap: vi.fn(async () => new Map()),
}))

import { getCasesForFacility } from "@/lib/actions/case-costing/cases-list"
import { getTrueMarginReport } from "@/lib/actions/case-costing/true-margin"
import {
  getFacilityAveragesForFacility,
  getSurgeonScorecardsForFacility,
} from "@/lib/actions/case-costing/surgeons"
import { loadSurgeonScorecardReportData } from "@/lib/pdf/surgeon-scorecard-data"
import { getPayorContractMarginSummary } from "@/lib/actions/case-costing/payor-margin"
import { calculatePayorMargins } from "@/lib/actions/payor-contracts"
import { getCase, getCases, getCaseCostingReportData } from "@/lib/actions/cases"
import { getFacilityPayorMix } from "@/lib/actions/case-costing/payor-mix"
import {
  reimbursementBasisCounts,
  reimbursementBasisSplit,
} from "@/lib/case-costing/priced-margin"
import type { ReimbursementBasis } from "@/lib/case-costing/reimbursement-basis"
import { getFacilityAnalysisData } from "@/lib/actions/facility-analysis-data"
import { getFacilityCurrentStateForVendor } from "@/lib/actions/vendor-prospective"

async function analysisAndVendorTotals() {
  const analysis = await getFacilityAnalysisData({ start: "2026-01-01", end: "2026-12-31" })
  const vendor = await getFacilityCurrentStateForVendor("fac-1")
  return {
    analysis: analysis.avgCoveredCaseReimbursement * analysis.reimbursementCoverage.withRate,
    analysisPriced: analysis.reimbursementCoverage.withRate,
    vendor: vendor.measuredReimbursement,
    vendorPriced: vendor.reimbursementCoverage.withRate,
  }
}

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

  it("the case detail reads the same reimbursement and margin as the list", async () => {
    const details = await Promise.all(caseRows.map((c) => getCase(c.id)))
    expect(details.map((d) => d.totalReimbursement)).toEqual(CASES.map((c) => c.expected))
    expect(details.map((d) => d.margin)).toEqual(CASES.map((c) => c.expected - 1000))
  })

  it("payor mix reimbursement sums to the same total, bucketed by the case's payor", async () => {
    const mix = await getFacilityPayorMix()
    expect(mix.totalReimbursement).toBe(expectedTotal)
    expect(mix.reimbursementByPayor).toMatchObject({
      commercial: 10000 + 12000 + 12000 + 12000 + 10000 + 10000 + 12000 + 12000 + 3000,
      medicare: 7000 + 7000,
      medicaid: 0,
      private: 3000,
      workers_comp: 0,
      other: 0,
    })
  })

  it("the costing report's average margin is per priced case, with its coverage", async () => {
    const report = await getCaseCostingReportData({})
    const pricedCount = CASES.filter((c) => c.expected > 0).length
    expect(report.pricedCaseCount).toBe(pricedCount)
    expect(report.totalCases).toBe(CASES.length)
    expect(report.avgMarginPerPricedCase).toBeCloseTo(
      (expectedTotal - pricedCount * 1000) / pricedCount,
      9,
    )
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
    expect(anthem).toMatchObject({ totalCases: 2, pricedCases: 2, estReimbursement: 20000 })
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect(aetna).toMatchObject({ totalCases: 2, pricedCases: 2, estReimbursement: 24000 })
    const ma = await getPayorContractMarginSummary("pc-ma")
    expect(ma).toMatchObject({ totalCases: 1, pricedCases: 1, estReimbursement: 7000 })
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
  const aetnaExpected = 12000 + 12000 + 12000 + 5000 + 2500 + 12000
  const anthemExpected = 10000
  const storedOutOfTerm = 800

  beforeEach(() => {
    state.contracts = PAYOR_CONTRACTS
    state.cases = rows
  })

  it("the margin card and the margin calculator report the same priced count, totals and margin", async () => {
    for (const [payorContractId, cases, priced, total] of [
      ["pc-aetna", 7, 6, aetnaExpected],
      ["pc-anthem", 1, 1, anthemExpected],
      ["pc-ma", 0, 0, 0],
    ] as const) {
      const card = await getPayorContractMarginSummary(payorContractId)
      const calc = await calculatePayorMargins({ payorContractId })
      expect(
        [card?.totalCases, card?.pricedCases, card?.estReimbursement],
        `${payorContractId} card`,
      ).toEqual([cases, priced, total])
      expect(
        [calc.totalCases, calc.pricedCases, calc.totalEstimatedReimbursement],
        `${payorContractId} calculator`,
      ).toEqual([cases, priced, total])
      expect(
        [calc.totalSpend, calc.pricedSpend, calc.totalMargin, calc.avgMarginPercent],
        `${payorContractId} margin parity`,
      ).toEqual([card?.totalSpend, card?.pricedSpend, card?.totalMargin, card?.marginPct])
      expect(calc.totalMargin, `${payorContractId} priced margin`).toBe(total - priced * 1000)
      expect(calc.avgMarginPercent, `${payorContractId} margin %`).toBe(
        priced === 0 ? null : ((total - priced * 1000) / total) * 100,
      )
    }
  })

  it("a case outside the contract's term is on neither single-contract surface, stored reimbursement or not", async () => {
    const card = await getPayorContractMarginSummary("pc-aetna")
    const calc = await calculatePayorMargins({ payorContractId: "pc-aetna" })
    const ids = calc.caseMargins.map((c) => c.caseId)
    expect(ids).not.toContain("stored-out-of-term")
    expect(ids).not.toContain("out-of-term")
    expect(card?.linkedOutOfTermCases).toBe(0)
    const unpriced = calc.caseMargins.find((c) => c.caseId === "unpriced-cpt")
    expect(unpriced).toMatchObject({ matched: false, estimatedReimbursement: 0, marginPercent: null })
  })

  it("a stored reimbursement wins over the contract rate on both, as it does facility-wide", async () => {
    const calc = await calculatePayorMargins({ payorContractId: "pc-aetna" })
    const byId = new Map(calc.caseMargins.map((c) => [c.caseId, c.estimatedReimbursement]))
    expect(byId.get("stored-below-rate")).toBe(5000)
    expect(byId.get("stored-no-cpt")).toBe(2500)
    const facilityWide = new Map(
      (await getCasesForFacility()).map((r) => [r.id, r.totalReimbursement]),
    )
    expect([...byId.keys()].map((id) => [id, facilityWide.get(id)])).toEqual([...byId])
  })

  it("each case is priced the same on every surface; the cases no contract's card claims keep their facility-wide price", async () => {
    const facilityWide = await getCasesForFacility()
    expect(facilityWide.find((r) => r.id === "stored-out-of-term")?.totalReimbursement).toBe(
      storedOutOfTerm,
    )
    const facilityTotal = facilityWide.reduce((s, r) => s + r.totalReimbursement, 0)
    expect(facilityTotal).toBe(aetnaExpected + anthemExpected + 3000 + storedOutOfTerm)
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
    expect(summary).toMatchObject({ totalCases: 1, pricedCases: 1, estReimbursement: 10000 })
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect(aetna).toMatchObject({ totalCases: 1, pricedCases: 0, estReimbursement: 0 })
  })
})

describe("a multiple-procedure rule prices a multi-CPT case the same way on every surface", () => {
  const twoRates = [
    { cptCode: "27447", rate: 10000 },
    { cptCode: "29881", rate: 4000 },
    { cptCode: "29826", rate: 2000 },
  ]
  const anthemNoRule: ContractFixture = {
    ...PAYOR_CONTRACTS[0]!,
    cptRates: twoRates,
    multiProcedureRule: {},
  }
  const aetnaRule: ContractFixture = {
    ...PAYOR_CONTRACTS[1]!,
    cptRates: twoRates,
    multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: 25 },
  }
  const maLegacyRule: ContractFixture = {
    ...PAYOR_CONTRACTS[2]!,
    cptRates: twoRates,
    multiProcedureRule: { reductionPercent: 50, appliesTo: "secondary" },
  }
  const procedures = (...codes: string[]) => codes.map((cptCode, i) => ({ id: `mp-${i}`, cptCode }))
  const fixtures: Array<{
    id: string
    payorClass: string
    link?: string
    stored?: number
    primary: string
    codes: string[]
    expected: number
    contract: "pc-anthem" | "pc-aetna" | "pc-ma" | null
  }> = [
    { id: "anthem-two", payorClass: "Anthem BCBS", primary: "29881", codes: ["29881", "27447"], expected: 10000, contract: "pc-anthem" },
    { id: "anthem-three", payorClass: "Anthem BCBS", primary: "29826", codes: ["29826", "29881", "27447"], expected: 10000, contract: "pc-anthem" },
    { id: "aetna-one", payorClass: "Aetna PPO", primary: "27447", codes: ["27447"], expected: 10000, contract: "pc-aetna" },
    { id: "aetna-two", payorClass: "Aetna PPO", primary: "29881", codes: ["29881", "27447"], expected: 12000, contract: "pc-aetna" },
    { id: "aetna-three", payorClass: "Aetna PPO", primary: "29826", codes: ["29826", "29881", "27447"], expected: 12500, contract: "pc-aetna" },
    { id: "aetna-unrated-primary", payorClass: "Aetna PPO", primary: "99999", codes: ["99999", "29881", "29826"], expected: 5000, contract: "pc-aetna" },
    { id: "aetna-stored", payorClass: "Aetna PPO", stored: 3000, primary: "29881", codes: ["29881", "27447"], expected: 3000, contract: "pc-aetna" },
    { id: "ma-legacy-two", payorClass: "Aetna Medicare", primary: "29881", codes: ["29881", "27447", "29826"], expected: 13000, contract: "pc-ma" },
    { id: "linked-to-rule", payorClass: "Anthem BCBS", link: "pc-aetna", primary: "29881", codes: ["29881", "27447"], expected: 12000, contract: "pc-aetna" },
    { id: "linked-to-no-rule", payorClass: "Aetna PPO", link: "pc-anthem", primary: "29881", codes: ["29881", "27447"], expected: 10000, contract: "pc-anthem" },
    { id: "self-pay", payorClass: "Self-Pay", primary: "29881", codes: ["29881", "27447"], expected: 0, contract: null },
  ]
  const rows = fixtures.map((f) => ({
    ...caseRows[0]!,
    id: f.id,
    caseNumber: f.id,
    payorClass: f.payorClass,
    payorContractId: f.link ?? null,
    totalReimbursement: f.stored ?? 0,
    primaryCptCode: f.primary,
    procedures: procedures(...f.codes),
  }))
  const total = fixtures.reduce((s, f) => s + f.expected, 0)
  const totalFor = (contract: string) =>
    fixtures.filter((f) => f.contract === contract).reduce((s, f) => s + f.expected, 0)

  beforeEach(() => {
    state.contracts = [anthemNoRule, aetnaRule, maLegacyRule]
    state.cases = rows
  })

  it("the case lists price each case by its contract's rule, or its highest rate when there is none", async () => {
    const list = await getCasesForFacility()
    expect(list.map((r) => [r.id, r.totalReimbursement])).toEqual(
      fixtures.map((f) => [f.id, f.expected]),
    )
    const page = await getCases({ pageSize: fixtures.length })
    expect(page.cases.map((r) => r.totalReimbursement)).toEqual(fixtures.map((f) => f.expected))
  })

  it("the facility-wide totals agree", async () => {
    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
    })
    expect(report.summary.totalRevenue).toBe(total)
    const averages = await getFacilityAveragesForFacility()
    expect((averages.avgReimbursementPerPricedCase ?? 0) * averages.pricedCaseCount).toBeCloseTo(
      total,
      6,
    )
    expect((await getCaseCostingReportData({})).totalReimbursement).toBe(total)
    expect((await loadSurgeonScorecardReportData("fac-1")).totalReimbursement).toBe(total)
    const scorecards = await getSurgeonScorecardsForFacility()
    expect(scorecards.reduce((s, x) => s + x.totalReimbursement, 0)).toBe(total)
    const extra = await analysisAndVendorTotals()
    const priced = fixtures.filter((f) => f.expected > 0).length
    expect(extra.analysis).toBeCloseTo(total, 6)
    expect(extra.vendor).toBe(total)
    expect([extra.analysisPriced, extra.vendorPriced]).toEqual([priced, priced])
  })

  it("the single-contract surfaces agree with each other and add up to the facility total", async () => {
    let sum = 0
    for (const payorContractId of ["pc-anthem", "pc-aetna", "pc-ma"]) {
      const card = await getPayorContractMarginSummary(payorContractId)
      const calc = await calculatePayorMargins({ payorContractId })
      expect(card?.estReimbursement, `${payorContractId} card`).toBe(totalFor(payorContractId))
      expect(calc.totalEstimatedReimbursement, `${payorContractId} calculator`).toBe(
        totalFor(payorContractId),
      )
      const byId = new Map(calc.caseMargins.map((c) => [c.caseId, c.estimatedReimbursement]))
      for (const f of fixtures.filter((x) => x.contract === payorContractId)) {
        expect(byId.get(f.id), `${f.id}`).toBe(f.expected)
      }
      sum += calc.totalEstimatedReimbursement
    }
    expect(sum).toBe(total)
  })

  it("clearing the rule returns every surface to the highest single rate", async () => {
    state.contracts = [anthemNoRule, { ...aetnaRule, multiProcedureRule: {} }, { ...maLegacyRule, multiProcedureRule: {} }]
    const list = await getCasesForFacility()
    const byId = new Map(list.map((r) => [r.id, r.totalReimbursement]))
    expect(byId.get("aetna-three")).toBe(10000)
    expect(byId.get("aetna-unrated-primary")).toBe(4000)
    expect(byId.get("ma-legacy-two")).toBe(10000)
    const calc = await calculatePayorMargins({ payorContractId: "pc-aetna" })
    const card = await getPayorContractMarginSummary("pc-aetna")
    expect(calc.totalEstimatedReimbursement).toBe(card?.estReimbursement)
    expect(calc.totalEstimatedReimbursement).toBe(10000 + 10000 + 10000 + 4000 + 3000 + 10000)
  })
})

describe("a case pooled across two contracts is priced once, by per-case resolution, on every facility-wide surface", () => {
  const rates = [
    { cptCode: "27447", rate: 10000 },
    { cptCode: "29881", rate: 4000 },
  ]
  const anthemNoRule: ContractFixture = { ...PAYOR_CONTRACTS[0]!, cptRates: rates, multiProcedureRule: {} }
  const aetnaRule: ContractFixture = {
    ...PAYOR_CONTRACTS[1]!,
    cptRates: rates,
    multiProcedureRule: { primaryPercent: 100, secondaryPercent: 50, additionalPercent: null },
  }
  const aetnaRenewal: ContractFixture = {
    ...PAYOR_CONTRACTS[1]!,
    id: "pc-aetna-renewal",
    payorName: "Aetna Inc.",
    cptRates: [
      { cptCode: "27447", rate: 9000, effectiveDate: "2026-01-01" },
      { cptCode: "29881", rate: 3000, effectiveDate: "2026-01-01" },
    ],
    multiProcedureRule: {},
  }
  const twoCodes = [
    { id: "pool-a", cptCode: "29881" },
    { id: "pool-b", cptCode: "27447" },
  ]
  const pooledRows = [
    { ...caseRows[0]!, id: "cigna-pooled", caseNumber: "cigna-pooled", payorClass: "Cigna", primaryCptCode: "29881", procedures: twoCodes },
    { ...caseRows[0]!, id: "anthem-own", caseNumber: "anthem-own", payorClass: "Anthem BCBS", primaryCptCode: "29881", procedures: twoCodes },
    { ...caseRows[0]!, id: "aetna-own", caseNumber: "aetna-own", payorClass: "Aetna PPO", primaryCptCode: "29881", procedures: twoCodes },
  ]

  async function facilityWide() {
    const list = await getCasesForFacility()
    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
    })
    const extra = await analysisAndVendorTotals()
    return {
      byId: Object.fromEntries(list.map((r) => [r.id, r.totalReimbursement])),
      totals: [
        list.reduce((s, r) => s + r.totalReimbursement, 0),
        report.summary.totalRevenue,
        (await getCaseCostingReportData({})).totalReimbursement,
        (await loadSurgeonScorecardReportData("fac-1")).totalReimbursement,
        Math.round(extra.analysis * 100) / 100,
        extra.vendor,
      ],
    }
  }

  it("different payors: the pooled case takes the better contract, and the cards overlap on it", async () => {
    state.contracts = [anthemNoRule, aetnaRule]
    state.cases = pooledRows
    const wide = await facilityWide()
    expect(wide.byId).toEqual({ "cigna-pooled": 12000, "anthem-own": 10000, "aetna-own": 12000 })
    expect(wide.totals).toEqual([34000, 34000, 34000, 34000, 34000, 34000])
    const anthem = await getPayorContractMarginSummary("pc-anthem")
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect([anthem?.totalCases, anthem?.estReimbursement]).toEqual([2, 20000])
    expect([aetna?.totalCases, aetna?.estReimbursement]).toEqual([2, 24000])
    expect((anthem?.estReimbursement ?? 0) + (aetna?.estReimbursement ?? 0)).not.toBe(34000)
    expect((await calculatePayorMargins({ payorContractId: "pc-anthem" })).totalEstimatedReimbursement).toBe(20000)
    expect((await calculatePayorMargins({ payorContractId: "pc-aetna" })).totalEstimatedReimbursement).toBe(24000)
  })

  it("same payor: a renewal with lower dated rates wins over the older undated contract everywhere", async () => {
    state.contracts = [aetnaRule, aetnaRenewal]
    state.cases = pooledRows
    const wide = await facilityWide()
    expect(wide.byId).toEqual({ "cigna-pooled": 9000, "anthem-own": 9000, "aetna-own": 9000 })
    expect(wide.totals).toEqual([27000, 27000, 27000, 27000, 27000, 27000])
    const older = await getPayorContractMarginSummary("pc-aetna")
    const renewal = await getPayorContractMarginSummary("pc-aetna-renewal")
    expect(older?.estReimbursement).toBe(36000)
    expect(renewal?.estReimbursement).toBe(27000)
  })
})

describe("contracted and estimated reimbursement agree on every surface", () => {
  const pooledExtras = [
    { ...caseRows[0]!, id: "uhc-pooled", caseNumber: "uhc-pooled", payorClass: "UnitedHealthcare" },
    { ...caseRows[0]!, id: "generic-pooled", caseNumber: "generic-pooled", payorClass: "Commercial" },
  ]
  const rows = [...caseRows, ...pooledExtras]
  const expectedBasis: ReimbursementBasis[] = [
    "name_matched",
    "name_matched",
    "pooled",
    "name_matched",
    "none",
    "none",
    "none",
    "stored",
    "none",
    "none",
    "none",
    "linked",
    "linked",
    "linked",
    "linked",
    "linked",
    "name_matched",
    "none",
    "stored",
    "pooled",
    "pooled",
  ]
  const estimated = 12000 * 3
  const contracted = expectedTotal + 12000 * 2 - estimated
  const priced = CASES.filter((c) => c.expected > 0).length + 2
  const window = { facilityId: "fac-1", periodStart: "2026-01-01", periodEnd: "2026-12-31" }

  beforeEach(() => {
    state.contracts = PAYOR_CONTRACTS
    state.cases = rows
  })

  it("the fixture has contracted, estimated and unpriced cases", () => {
    expect([contracted, estimated]).toEqual([98000, 36000])
    expect(expectedBasis).toHaveLength(rows.length)
  })

  it("every case list marks each case with the basis the resolver used, and names the contract", async () => {
    const list = await getCasesForFacility()
    expect(list.map((r) => r.reimbursementBasis)).toEqual(expectedBasis)
    const page = await getCases({ pageSize: rows.length })
    expect(page.cases.map((r) => r.reimbursementBasis)).toEqual(expectedBasis)
    expect(page.cases.map((r) => r.reimbursementContractName)).toEqual(
      list.map((r) => r.reimbursementContractName),
    )
    const byId = new Map(list.map((r) => [r.id, r]))
    expect(byId.get("uhc-pooled")?.reimbursementContractName).toBe("Aetna")
    expect(byId.get("case-0")?.reimbursementContractName).toBe(PAYOR_CONTRACTS[0]!.payorName)
    expect(byId.get("case-7")?.reimbursementContractName).toBeNull()
    expect(byId.get("case-4")?.reimbursementContractName).toBeNull()
    for (const r of list) {
      const detail = await getCase(r.id)
      expect(
        [detail.totalReimbursement, detail.reimbursementBasis, detail.reimbursementContractName],
        `${r.id}`,
      ).toEqual([r.totalReimbursement, r.reimbursementBasis, r.reimbursementContractName])
    }
  })

  it("every facility-wide surface reports the same contracted and estimated totals and counts", async () => {
    const list = await getCasesForFacility()
    const listSplit = reimbursementBasisSplit(
      list.map((r) => ({
        totalSpend: Number(r.totalSpend),
        totalReimbursement: r.totalReimbursement,
        reimbursementBasis: r.reimbursementBasis,
      })),
    )
    const page = await getCases({ pageSize: rows.length })
    const pageSplit = reimbursementBasisSplit(page.cases)
    const trueMargin = (await getTrueMarginReport(window)).summary
    const averages = await getFacilityAveragesForFacility()
    const scorecards = await getSurgeonScorecardsForFacility()
    const pdf = (await loadSurgeonScorecardReportData("fac-1")).margin.split
    const report = await getCaseCostingReportData({})
    const mix = await getFacilityPayorMix()
    const vendor = await getFacilityCurrentStateForVendor("fac-1")
    const analysis = await getFacilityAnalysisData({ start: "2026-01-01", end: "2026-12-31" })
    const annualize = analysis.measuredReimbursement / (contracted + estimated)

    const surfaces: Record<string, [number, number, number, number]> = {
      "cases list": [
        listSplit.contractedReimbursement,
        listSplit.estimatedReimbursement,
        listSplit.estimatedCaseCount,
        listSplit.pricedCaseCount,
      ],
      "paged cases": [
        pageSplit.contractedReimbursement,
        pageSplit.estimatedReimbursement,
        pageSplit.estimatedCaseCount,
        pageSplit.pricedCaseCount,
      ],
      "true margin": [
        trueMargin.contractedRevenue,
        trueMargin.estimatedRevenue,
        trueMargin.estimatedCaseCount,
        trueMargin.pricedCaseCount,
      ],
      "facility averages": [
        averages.contractedReimbursement,
        averages.estimatedReimbursement,
        averages.estimatedCaseCount,
        averages.pricedCaseCount,
      ],
      "surgeon scorecards": [
        scorecards.reduce((n, x) => n + x.contractedReimbursement, 0),
        scorecards.reduce((n, x) => n + x.estimatedReimbursement, 0),
        scorecards.reduce((n, x) => n + x.estimatedCaseCount, 0),
        scorecards.reduce((n, x) => n + x.pricedCaseCount, 0),
      ],
      "scorecard pdf": [
        pdf.contractedReimbursement,
        pdf.estimatedReimbursement,
        pdf.estimatedCaseCount,
        pdf.pricedCaseCount,
      ],
      "costing report": [
        report.contractedReimbursement,
        report.estimatedReimbursement,
        report.estimatedCaseCount,
        report.pricedCaseCount,
      ],
      "payor mix": [
        mix.contractedReimbursement,
        mix.estimatedReimbursement,
        mix.estimatedCaseCount,
        priced,
      ],
      "facility analysis": [
        Math.round(analysis.measuredContractedReimbursement / annualize),
        Math.round(analysis.measuredEstimatedReimbursement / annualize),
        analysis.reimbursementCoverage.estimated,
        analysis.reimbursementCoverage.withRate,
      ],
    }
    for (const [name, got] of Object.entries(surfaces)) {
      expect(got, `${name}`).toEqual([contracted, estimated, 3, priced])
    }
    expect(report.totalReimbursement).toBe(contracted + estimated)
    expect(vendor.measuredReimbursement).toBe(contracted + estimated)
    expect(vendor.reimbursementCoverage).toEqual({ withRate: priced, totalCases: rows.length })
    expect(mix.totalReimbursement).toBe(contracted + estimated)
    expect(
      analysis.measuredContractedReimbursement + analysis.measuredEstimatedReimbursement,
    ).toBeCloseTo(analysis.measuredReimbursement, 6)
  })

  it("the vendor sees the facility's total only, never the contracted and estimated split", async () => {
    const vendor = await getFacilityCurrentStateForVendor("fac-1")
    expect(Object.keys(vendor).sort()).toEqual(
      [
        "annualCaseVolume",
        "currentVendorSpend",
        "facilityId",
        "facilityName",
        "hasData",
        "measuredReimbursement",
        "mode",
        "reimbursementCoverage",
      ].sort(),
    )
    expect(Object.keys(vendor.reimbursementCoverage).sort()).toEqual(["totalCases", "withRate"])
    expect(JSON.stringify(vendor)).not.toMatch(/estimated|contracted|pooled|basis/i)
  })

  it("payor mix puts the estimate on the class of the cases it prices", async () => {
    const mix = await getFacilityPayorMix()
    expect(mix.estimatedReimbursementByPayor.commercial).toBe(estimated)
    expect(mix.estimatedCasesByPayor.commercial).toBe(3)
    const others = Object.entries(mix.estimatedReimbursementByPayor).filter(
      ([key]) => key !== "commercial",
    )
    expect(others.every(([, amount]) => amount === 0)).toBe(true)
  })

  it("contracted-only margin % leaves the estimated cases out of both sides", async () => {
    const averages = await getFacilityAveragesForFacility()
    const contractedCases = priced - 3
    expect(averages.contractedMarginPct).toBeCloseTo(
      ((contracted - contractedCases * 1000) / contracted) * 100,
      9,
    )
    expect(averages.avgMarginPct).toBeCloseTo(
      ((contracted + estimated - priced * 1000) / (contracted + estimated)) * 100,
      9,
    )
    const trueMargin = (await getTrueMarginReport(window)).summary
    expect(trueMargin.contractedStandardMarginPercent).toBeCloseTo(
      averages.contractedMarginPct ?? Number.NaN,
      9,
    )
  })

  it("the margin card and the calculator mark the same cases linked, name-matched and pooled", async () => {
    const list = await getCasesForFacility()
    const facilityBasis = new Map(list.map((r) => [r.id, r.reimbursementBasis]))
    for (const payorContractId of ["pc-anthem", "pc-aetna", "pc-ma"]) {
      const card = await getPayorContractMarginSummary(payorContractId)
      const calc = await calculatePayorMargins({ payorContractId })
      expect(card?.basisCounts, `${payorContractId}`).toEqual(calc.basisCounts)
      expect(
        [card?.contractedReimbursement, card?.estimatedReimbursement, card?.estimatedCases],
        `${payorContractId}`,
      ).toEqual([calc.contractedReimbursement, calc.estimatedReimbursement, calc.estimatedCases])
      expect(card?.contractedMarginPct, `${payorContractId}`).toBe(calc.contractedMarginPercent)
      expect(
        (card?.contractedReimbursement ?? 0) + (card?.estimatedReimbursement ?? 0),
        `${payorContractId}`,
      ).toBe(card?.estReimbursement)
      expect(calc.basisCounts).toEqual(
        reimbursementBasisCounts(
          calc.caseMargins.map((c) => ({
            totalReimbursement: c.estimatedReimbursement,
            reimbursementBasis: c.reimbursementBasis,
          })),
        ),
      )
      for (const c of calc.caseMargins.filter((x) => x.matched)) {
        expect(c.reimbursementBasis, `${payorContractId} ${c.caseId}`).toBe(
          facilityBasis.get(c.caseId),
        )
      }
    }
    const aetna = await getPayorContractMarginSummary("pc-aetna")
    expect(aetna?.basisCounts).toEqual({
      stored: 1,
      linked: 2,
      name_matched: 2,
      pooled: 3,
      none: 0,
    })
    expect([aetna?.contractedReimbursement, aetna?.estimatedReimbursement]).toEqual([
      12000 * 4 + 3000,
      estimated,
    ])
    const anthem = await getPayorContractMarginSummary("pc-anthem")
    expect(anthem?.basisCounts.pooled).toBe(3)
    expect(anthem?.estimatedReimbursement).toBe(30000)
  })

  it("with nothing pooled, every surface reports no estimate", async () => {
    state.cases = caseRows.filter((_, i) => expectedBasis[i] !== "pooled")
    const averages = await getFacilityAveragesForFacility()
    const mix = await getFacilityPayorMix()
    const report = await getCaseCostingReportData({})
    const trueMargin = (await getTrueMarginReport(window)).summary
    expect([
      averages.estimatedReimbursement,
      averages.estimatedCaseCount,
      mix.estimatedReimbursement,
      report.estimatedReimbursement,
      trueMargin.estimatedRevenue,
    ]).toEqual([0, 0, 0, 0, 0])
    expect(averages.contractedReimbursement).toBe(expectedTotal - 12000)
    expect(averages.contractedMarginPct).toBe(averages.avgMarginPct)
  })
})
