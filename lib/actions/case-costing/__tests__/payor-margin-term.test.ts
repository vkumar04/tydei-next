import { describe, it, expect, vi, beforeEach } from "vitest"

const m = vi.hoisted(() => ({
  contractFindFirst: vi.fn(),
  contractFindMany: vi.fn(),
  caseFindMany: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    payorContract: { findFirst: m.contractFindFirst, findMany: m.contractFindMany },
    case: { findMany: m.caseFindMany },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

import {
  getPayorContractMarginSummary,
  getPayorContractsForFacility,
} from "@/lib/actions/case-costing/payor-margin"

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
})

const FACILITY_CONTRACTS = [
  { id: "pc-1", payorName: "Aetna", payorType: "commercial" },
  { id: "pc-2", payorName: "Anthem Blue Cross Blue Shield", payorType: "commercial" },
  { id: "pc-3", payorName: "Humana Medicare Advantage", payorType: "medicare_advantage" },
]

describe("getPayorContractMarginSummary", () => {
  beforeEach(() => {
    m.contractFindMany.mockResolvedValue(FACILITY_CONTRACTS)
  })

  it("prices only the cases inside the contract's term", async () => {
    m.contractFindFirst.mockResolvedValue({
      id: "pc-1",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2024-12-31"),
      cptRates: [{ cptCode: "29881", rate: 1000 }],
    })
    m.caseFindMany.mockResolvedValue([
      { id: "c1", payorClass: "Aetna PPO", primaryCptCode: "29881", dateOfSurgery: new Date("2024-05-01"), totalSpend: 400, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c2", payorClass: "Commercial", primaryCptCode: "29881", dateOfSurgery: new Date("2025-05-01"), totalSpend: 300, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c3", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2023-05-01"), totalSpend: 200, totalReimbursement: 0, payorContractId: null, procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(m.contractFindFirst.mock.calls[0]![0].where).toEqual({
      id: "pc-1",
      facilityId: "fac-1",
      status: { in: ["active", "expired"] },
    })
    expect(summary).toMatchObject({
      totalCases: 3,
      cptMatched: 1,
      estReimbursement: 1000,
      matchedSpend: 400,
      unmatchedCases: 2,
      unmatchedSpend: 500,
    })
  })
})

describe("getPayorContractMarginSummary — only the contract's own CPTs match", () => {
  beforeEach(() => {
    m.contractFindMany.mockResolvedValue(FACILITY_CONTRACTS)
    m.contractFindFirst.mockResolvedValue({
      id: "pc-1",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2025-12-31"),
      cptRates: [
        { cptCode: "29881", rate: 1000, effectiveDate: "2024-01-01" },
        { cptCode: "29881", rate: 1100, effectiveDate: "2025-01-01" },
      ],
    })
  })

  it("an in-term case whose CPT the contract does not price is unmatched and adds nothing", async () => {
    m.caseFindMany.mockResolvedValue([
      { id: "c1", payorClass: "Aetna PPO", primaryCptCode: "27447", dateOfSurgery: new Date("2024-05-01"), totalSpend: 800, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c2", payorClass: "Commercial", primaryCptCode: null, dateOfSurgery: new Date("2024-05-01"), totalSpend: 50, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c3", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2025-05-01"), totalSpend: 400, totalReimbursement: 0, payorContractId: null, procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(summary).toMatchObject({
      totalCases: 3,
      cptMatched: 1,
      estReimbursement: 1100,
      matchedSpend: 400,
      unmatchedCases: 2,
      unmatchedSpend: 850,
      totalMargin: 700,
    })
  })
})

describe("getPayorContractMarginSummary — only cases compatible with the contract count", () => {
  it("drops Medicare, self-pay, blank and other-payor cases before counting", async () => {
    m.contractFindMany.mockResolvedValue(FACILITY_CONTRACTS)
    m.contractFindFirst.mockResolvedValue({
      id: "pc-1",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2024-12-31"),
      cptRates: [{ cptCode: "29881", rate: 1000 }],
    })
    const at = new Date("2024-05-01")
    m.caseFindMany.mockResolvedValue([
      { id: "aetna", payorClass: "Aetna PPO", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "pooled", payorClass: "Cigna", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "anthem", payorClass: "Anthem BCBS", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "medicare", payorClass: "Medicare", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "ma", payorClass: "Medicare Advantage", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "self", payorClass: "Self-Pay", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "blank", payorClass: null, primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(m.contractFindMany.mock.calls[0]![0].where).toEqual({
      facilityId: "fac-1",
      status: { in: ["active", "expired"] },
    })
    expect(summary).toMatchObject({
      totalCases: 2,
      cptMatched: 2,
      estReimbursement: 2000,
      totalSpend: 200,
    })
  })
})

describe("getPayorContractsForFacility", () => {
  it("labels a contract whose term has ended", async () => {
    m.contractFindMany.mockResolvedValue([
      {
        id: "pc-1",
        payorName: "Aetna",
        contractNumber: "A-1",
        status: "active",
        effectiveDate: new Date("2020-01-01"),
        expirationDate: new Date("2021-01-01"),
      },
    ])
    expect(await getPayorContractsForFacility()).toEqual([
      { id: "pc-1", label: "Aetna — A-1 (expired)" },
    ])
  })
})
