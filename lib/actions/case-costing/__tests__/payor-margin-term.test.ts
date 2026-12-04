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

import { countStrandedPayorLinks } from "@/lib/case-costing/stranded-payor-links"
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

  it("counts only the cases inside the contract's term", async () => {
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
      totalCases: 1,
      pricedCases: 1,
      estReimbursement: 1000,
      totalSpend: 400,
      pricedSpend: 400,
      totalMargin: 600,
      marginPct: 60,
      unpricedCases: 0,
      unpricedSpend: 0,
      linkedOutOfTermCases: 0,
    })
  })

  it("a stored reimbursement on a case outside the term does not count toward this contract", async () => {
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
      { id: "in", payorClass: "Aetna PPO", primaryCptCode: "29881", dateOfSurgery: new Date("2024-05-01"), totalSpend: 400, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "stored-in", payorClass: "Aetna", primaryCptCode: "99999", dateOfSurgery: new Date("2024-12-31"), totalSpend: 100, totalReimbursement: 900, payorContractId: null, procedures: [] },
      { id: "stored-after", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2025-01-01"), totalSpend: 300, totalReimbursement: 5000, payorContractId: null, procedures: [] },
      { id: "stored-before-linked", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2023-12-31"), totalSpend: 200, totalReimbursement: 7000, payorContractId: "pc-1", procedures: [] },
      { id: "linked-after", payorClass: null, primaryCptCode: "29881", dateOfSurgery: new Date("2025-06-01"), totalSpend: 50, totalReimbursement: 0, payorContractId: "pc-1", procedures: [] },
      { id: "linked-elsewhere-after", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2025-06-01"), totalSpend: 50, totalReimbursement: 0, payorContractId: "pc-2", procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(summary).toMatchObject({
      totalCases: 2,
      pricedCases: 2,
      estReimbursement: 1900,
      totalSpend: 500,
      pricedSpend: 500,
      totalMargin: 1400,
      unpricedCases: 0,
      linkedOutOfTermCases: 2,
    })
  })

  it("the card's out-of-term link count is the set the edit warning counts", async () => {
    const contract = {
      id: "pc-1",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2024-12-31"),
      cptRates: [{ cptCode: "29881", rate: 1000 }],
    }
    const cases = [
      { id: "linked-in", dateOfSurgery: new Date("2024-05-01"), totalReimbursement: 0, payorContractId: "pc-1" },
      { id: "linked-out-stored", dateOfSurgery: new Date("2023-12-31"), totalReimbursement: 7000, payorContractId: "pc-1" },
      { id: "linked-out-unpriced", dateOfSurgery: new Date("2025-06-01"), totalReimbursement: 0, payorContractId: "pc-1" },
      { id: "linked-elsewhere-out", dateOfSurgery: new Date("2025-06-01"), totalReimbursement: 0, payorContractId: "pc-2" },
      { id: "pooled-out", dateOfSurgery: new Date("2025-06-01"), totalReimbursement: 0, payorContractId: null },
    ].map((c) => ({ ...c, payorClass: "Aetna", primaryCptCode: "29881", totalSpend: 100, procedures: [] }))
    m.contractFindFirst.mockResolvedValue(contract)
    m.caseFindMany.mockResolvedValue(cases)
    const summary = await getPayorContractMarginSummary("pc-1")
    const findMany = vi.fn(async ({ where }: { where: { payorContractId: string } }) =>
      cases.filter((c) => c.payorContractId === where.payorContractId),
    )
    const warning = await countStrandedPayorLinks(
      { case: { findMany } } as never,
      { ...contract, facilityId: "fac-1" },
    )
    expect(findMany.mock.calls[0]![0].where).toEqual({ payorContractId: "pc-1", facilityId: "fac-1" })
    expect(warning).toEqual({ outOfTerm: 2, ineligible: 0 })
    expect(summary?.linkedOutOfTermCases).toBe(warning?.outOfTerm)
  })

  it("reports no margin percent when nothing is priced", async () => {
    m.contractFindFirst.mockResolvedValue({
      id: "pc-1",
      payorName: "Aetna",
      payorType: "commercial",
      contractNumber: "A-1",
      status: "active",
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2024-12-31"),
      cptRates: [],
    })
    m.caseFindMany.mockResolvedValue([
      { id: "c1", payorClass: "Aetna PPO", primaryCptCode: "29881", dateOfSurgery: new Date("2024-05-01"), totalSpend: 400, totalReimbursement: 0, payorContractId: null, procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(summary).toMatchObject({
      totalCases: 1,
      pricedCases: 0,
      totalMargin: 0,
      marginPct: null,
      unpricedCases: 1,
      unpricedSpend: 400,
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

  it("an in-term case whose CPT the contract does not price is unpriced and adds nothing", async () => {
    m.caseFindMany.mockResolvedValue([
      { id: "c1", payorClass: "Aetna PPO", primaryCptCode: "27447", dateOfSurgery: new Date("2024-05-01"), totalSpend: 800, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c2", payorClass: "Aetna Choice POS", primaryCptCode: null, dateOfSurgery: new Date("2024-05-01"), totalSpend: 50, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "c3", payorClass: "Aetna", primaryCptCode: "29881", dateOfSurgery: new Date("2025-05-01"), totalSpend: 400, totalReimbursement: 0, payorContractId: null, procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(summary).toMatchObject({
      totalCases: 3,
      pricedCases: 1,
      estReimbursement: 1100,
      pricedSpend: 400,
      unpricedCases: 2,
      unpricedSpend: 850,
      totalMargin: 700,
    })
  })
})

describe("getPayorContractMarginSummary — every unlinked in-term case counts, whatever its payor", () => {
  it("counts every payor's in-term case and leaves off only a case linked to another contract", async () => {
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
      { id: "cigna", payorClass: "Cigna", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "anthem", payorClass: "Anthem BCBS", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "medicare", payorClass: "Medicare", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "ma", payorClass: "Medicare Advantage", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "self", payorClass: "Self-Pay", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "blank", payorClass: null, primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: null, procedures: [] },
      { id: "linked-elsewhere", payorClass: "Aetna PPO", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: "pc-2", procedures: [] },
      { id: "linked-here", payorClass: "Self-Pay", primaryCptCode: "29881", dateOfSurgery: at, totalSpend: 100, totalReimbursement: 0, payorContractId: "pc-1", procedures: [] },
    ])
    const summary = await getPayorContractMarginSummary("pc-1")
    expect(m.contractFindMany.mock.calls[0]![0].where).toEqual({
      facilityId: "fac-1",
      status: { in: ["active", "expired"] },
    })
    expect(summary).toMatchObject({
      totalCases: 8,
      pricedCases: 8,
      estReimbursement: 8000,
      totalSpend: 800,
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
