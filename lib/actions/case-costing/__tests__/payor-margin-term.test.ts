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

describe("getPayorContractMarginSummary", () => {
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
      { id: "c1", primaryCptCode: "29881", dateOfSurgery: new Date("2024-05-01"), totalSpend: 400 },
      { id: "c2", primaryCptCode: "29881", dateOfSurgery: new Date("2025-05-01"), totalSpend: 300 },
      { id: "c3", primaryCptCode: "29881", dateOfSurgery: new Date("2023-05-01"), totalSpend: 200 },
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
      { id: "c1", primaryCptCode: "27447", dateOfSurgery: new Date("2024-05-01"), totalSpend: 800 },
      { id: "c2", primaryCptCode: null, dateOfSurgery: new Date("2024-05-01"), totalSpend: 50 },
      { id: "c3", primaryCptCode: "29881", dateOfSurgery: new Date("2025-05-01"), totalSpend: 400 },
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
