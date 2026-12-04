import { describe, it, expect, vi, beforeEach } from "vitest"

interface CaseRow {
  id: string
  facilityId: string
  payorClass?: string | null
  payorContractId?: string | null
  primaryCptCode?: string | null
  dateOfSurgery?: Date
  procedureCpts?: string[]
  totalReimbursement: number
}

interface ContractRow {
  id: string
  payorName: string
  payorType: string
  cptRates?: Array<{ cptCode: string; rate: number }>
  effectiveDate?: Date
  expirationDate?: Date
}

let caseRows: CaseRow[] = []
let lastSelect: Record<string, unknown> | null = null
let contractRows: ContractRow[] = []
let lastContractWhere: Record<string, unknown> | null = null

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(
        async ({
          where,
          select,
        }: {
          where: { facilityId: string }
          select: Record<string, unknown>
        }) => {
          lastSelect = select
          return caseRows
            .filter((c) => c.facilityId === where.facilityId)
            .map((c) => ({
              payorClass: c.payorClass ?? null,
              payorContractId: c.payorContractId ?? null,
              primaryCptCode: c.primaryCptCode ?? null,
              dateOfSurgery: c.dateOfSurgery ?? new Date("2026-03-01"),
              procedures: (c.procedureCpts ?? []).map((cptCode) => ({ cptCode })),
              totalReimbursement: c.totalReimbursement,
            }))
        },
      ),
    },
    payorContract: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        lastContractWhere = where
        return contractRows.map((c) => ({
          cptRates: [],
          effectiveDate: new Date("2025-01-01"),
          expirationDate: new Date("2026-12-31"),
          status: "active",
          ...c,
        }))
      }),
    },
  },
}))

const requireFacilityMock = vi.fn(async () => ({
  facility: { id: "fac-1" },
  user: { id: "user-1" },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: () => requireFacilityMock(),
}))

const logAuditMock = vi.fn(async (_args: Record<string, unknown>) => {})
vi.mock("@/lib/audit", () => ({
  logAudit: (args: Record<string, unknown>) => logAuditMock(args),
}))

import { getFacilityPayorMix } from "@/lib/actions/case-costing/payor-mix"

beforeEach(() => {
  vi.clearAllMocks()
  caseRows = []
  lastSelect = null
  contractRows = []
  lastContractWhere = null
  requireFacilityMock.mockResolvedValue({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })
})

describe("getFacilityPayorMix", () => {
  it("returns an all-zero summary when facility has no cases", async () => {
    const result = await getFacilityPayorMix()
    expect(result.totalCases).toBe(0)
    expect(result.totalReimbursement).toBe(0)
    expect(result.casesWithoutPayor).toBe(0)
    for (const p of Object.values(result.shares)) {
      expect(p).toBe(0)
    }
    for (const v of Object.values(result.reimbursementByPayor)) {
      expect(v).toBe(0)
    }
  })

  it("sums totalReimbursement across the facility's cases", async () => {
    caseRows = [
      { id: "c-1", facilityId: "fac-1", totalReimbursement: 1000 },
      { id: "c-2", facilityId: "fac-1", totalReimbursement: 2500 },
      { id: "c-3", facilityId: "fac-1", totalReimbursement: 500 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.totalCases).toBe(3)
    expect(result.totalReimbursement).toBe(4000)
  })

  it("classifies cases without a payorClass as casesWithoutPayor", async () => {
    caseRows = [
      { id: "c-1", facilityId: "fac-1", totalReimbursement: 100 },
      { id: "c-2", facilityId: "fac-1", totalReimbursement: 200 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.casesWithoutPayor).toBe(2)
    expect(result.shares.commercial).toBe(0)
    expect(result.shares.medicare).toBe(0)
  })

  it("maps Case.payorClass onto the canonical buckets (audit M8)", async () => {
    caseRows = [
      { id: "c-1", facilityId: "fac-1", payorClass: "blue_cross", totalReimbursement: 100 },
      { id: "c-2", facilityId: "fac-1", payorClass: "aetna", totalReimbursement: 200 },
      { id: "c-3", facilityId: "fac-1", payorClass: "medicare", totalReimbursement: 300 },
      { id: "c-4", facilityId: "fac-1", payorClass: null, totalReimbursement: 50 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.casesWithoutPayor).toBe(1)
    expect(result.shares.commercial).toBeCloseTo(2 / 3, 5)
    expect(result.shares.medicare).toBeCloseTo(1 / 3, 5)
    expect(result.reimbursementByPayor.commercial).toBe(300)
    expect(result.reimbursementByPayor.medicare).toBe(300)
  })

  it("only includes cases for the active facility", async () => {
    caseRows = [
      { id: "c-1", facilityId: "fac-1", totalReimbursement: 100 },
      { id: "c-2", facilityId: "fac-other", totalReimbursement: 999 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.totalCases).toBe(1)
    expect(result.totalReimbursement).toBe(100)
  })

  it("projects only the payor and pricing fields from Case (no overfetch)", async () => {
    await getFacilityPayorMix()
    expect(lastSelect).toEqual({
      payorClass: true,
      payorContractId: true,
      primaryCptCode: true,
      dateOfSurgery: true,
      totalReimbursement: true,
      procedures: { select: { cptCode: true } },
    })
  })

  it("prices a case with no stored reimbursement from the facility's pooled contract rates, like every other surface", async () => {
    contractRows = [
      { id: "pc-com", payorName: "Aetna", payorType: "commercial", cptRates: [{ cptCode: "27447", rate: 12000 }] },
      { id: "pc-ma", payorName: "Humana Gold Plus", payorType: "medicare_advantage", cptRates: [{ cptCode: "27447", rate: 7000 }] },
    ]
    caseRows = [
      { id: "rate", facilityId: "fac-1", payorClass: "Aetna PPO", primaryCptCode: "27447", totalReimbursement: 0 },
      { id: "procedure-rate", facilityId: "fac-1", payorClass: "Aetna", primaryCptCode: "99999", procedureCpts: ["27447"], totalReimbursement: 0 },
      { id: "stored-wins", facilityId: "fac-1", payorClass: "Aetna", primaryCptCode: "27447", totalReimbursement: 500 },
      { id: "linked", facilityId: "fac-1", payorClass: "Self-Pay", payorContractId: "pc-ma", primaryCptCode: "27447", totalReimbursement: 0 },
      { id: "out-of-term", facilityId: "fac-1", payorClass: "Aetna", primaryCptCode: "27447", dateOfSurgery: new Date("2027-06-01"), totalReimbursement: 0 },
      { id: "traditional-medicare", facilityId: "fac-1", payorClass: "Medicare", primaryCptCode: "27447", totalReimbursement: 0 },
      { id: "no-payor", facilityId: "fac-1", payorClass: null, primaryCptCode: "27447", totalReimbursement: 0 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.reimbursementByPayor).toMatchObject({
      commercial: 12000 + 12000 + 500,
      medicare: 7000 + 12000,
      medicaid: 0,
      private: 0,
    })
    expect(result.totalReimbursement).toBe(12000 + 12000 + 500 + 7000 + 12000 + 12000)
  })

  it("a valid link classifies the case by the linked contract's type, not its payorClass", async () => {
    contractRows = [
      { id: "pc-ma", payorName: "Humana Gold Plus", payorType: "medicare_advantage" },
      { id: "pc-mcd", payorName: "Molina", payorType: "medicaid_managed" },
      { id: "pc-com", payorName: "Aetna", payorType: "commercial" },
    ]
    caseRows = [
      { id: "c-1", facilityId: "fac-1", payorClass: "Humana", payorContractId: "pc-ma", totalReimbursement: 100 },
      { id: "c-2", facilityId: "fac-1", payorClass: null, payorContractId: "pc-mcd", totalReimbursement: 200 },
      { id: "c-3", facilityId: "fac-1", payorClass: "Self-Pay", payorContractId: "pc-com", totalReimbursement: 300 },
      { id: "c-4", facilityId: "fac-1", payorClass: "Humana", payorContractId: null, totalReimbursement: 400 },
      { id: "c-5", facilityId: "fac-1", payorClass: "Medicare", payorContractId: "pc-gone", totalReimbursement: 500 },
    ]
    const result = await getFacilityPayorMix()
    expect(result.casesWithoutPayor).toBe(0)
    expect(result.reimbursementByPayor).toMatchObject({
      medicare: 600,
      medicaid: 200,
      commercial: 700,
      private: 0,
    })
    expect(lastContractWhere).toEqual({
      facilityId: "fac-1",
      status: { in: ["active", "expired"] },
    })
  })

  it("emits a case_costing.payor_mix_viewed audit log", async () => {
    caseRows = [
      { id: "c-1", facilityId: "fac-1", totalReimbursement: 100 },
    ]
    await getFacilityPayorMix()
    expect(logAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "case_costing.payor_mix_viewed",
        entityType: "facility",
        entityId: "fac-1",
        metadata: expect.objectContaining({
          caseCount: 1,
          casesWithoutPayor: 1,
        }),
      }),
    )
  })
})
