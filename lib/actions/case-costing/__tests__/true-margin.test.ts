import { describe, it, expect, vi, beforeEach } from "vitest"

interface SupplyRow {
  extendedCost: number
  contractId: string | null
  isOnContract: boolean
  quantity: number
}

interface CaseRow {
  id: string
  caseNumber: string
  facilityId: string
  surgeonName: string | null
  primaryCptCode: string | null
  payorClass?: string | null
  totalSpend: number
  totalReimbursement: number
  dateOfSurgery: Date
  supplies: SupplyRow[]
  procedures?: { cptCode: string | null }[]
}

interface TermTierRow {
  tierNumber: number
  spendMin: number | null
  spendMax: number | null
  volumeMin: number | null
  volumeMax: number | null
  rebateValue: number
  rebateType: string
}

interface ContractRow {
  id: string
  vendorId: string
  vendor: { id: string; name: string }
  terms: { termType: string; tiers: TermTierRow[] }[]
}

let caseRows: CaseRow[] = []
let contractRows: ContractRow[] = []
let payorContractRows: {
  id: string
  payorName: string
  payorType: string
  cptRates: unknown
}[] = []
let cogSpendByContract: Record<string, number> = {}
let unitsByContract: Record<string, number> = {}

vi.mock("@/lib/db", () => ({
  prisma: {
    case: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { facilityId: string; dateOfSurgery: { gte: Date; lte: Date } }
        }) => {
          return caseRows
            .filter((c) => c.facilityId === where.facilityId)
            .filter(
              (c) =>
                c.dateOfSurgery >= where.dateOfSurgery.gte &&
                c.dateOfSurgery <= where.dateOfSurgery.lte,
            )
            .map((c) => ({
              ...c,
              supplies: c.supplies.map((s) => ({
                extendedCost: s.extendedCost,
                contractId: s.contractId,
                isOnContract: s.isOnContract,
                quantity: s.quantity,
              })),
              payorClass: c.payorClass ?? null,
              procedures: c.procedures ?? [],
            }))
        },
      ),
    },
    payorContract: {
      findMany: vi.fn(async () => payorContractRows),
    },
    contract: {
      findMany: vi.fn(
        async ({ where }: { where: { id: { in: string[] } } }) => {
          return contractRows.filter((c) => where.id.in.includes(c.id))
        },
      ),
    },
    cOGRecord: {
      groupBy: vi.fn(
        async ({ where }: { where: { contractId: { in: string[] } } }) =>
          where.contractId.in
            .filter((id) => cogSpendByContract[id] !== undefined)
            .map((id) => ({
              contractId: id,
              _sum: { extendedPrice: cogSpendByContract[id] },
            })),
      ),
    },
    caseSupply: {
      groupBy: vi.fn(
        async ({ where }: { where: { contractId: { in: string[] } } }) =>
          where.contractId.in
            .filter((id) => unitsByContract[id] !== undefined)
            .map((id) => ({
              contractId: id,
              _sum: { quantity: unitsByContract[id] },
            })),
      ),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))

import { getTrueMarginReport } from "@/lib/actions/case-costing/true-margin"

beforeEach(() => {
  vi.clearAllMocks()
  caseRows = []
  contractRows = []
  payorContractRows = []
  cogSpendByContract = {}
  unitsByContract = {}
})

function volumeContract(
  id: string,
  vendorId: string,
  vendorName: string,
  perUnitRate: number,
): ContractRow {
  return {
    id,
    vendorId,
    vendor: { id: vendorId, name: vendorName },
    terms: [
      {
        termType: "volume_rebate",
        tiers: [
          {
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            volumeMin: 0,
            volumeMax: null,
            rebateValue: perUnitRate,
            rebateType: "fixed_rebate_per_unit",
          },
        ],
      },
    ],
  }
}

describe("getTrueMarginReport — per-supply rebate allocation", () => {
  it("allocates each procedure's rebate from the supplies' own contract rules", async () => {
    contractRows = [
      volumeContract("ctr-medtronic", "vnd-medtronic", "Medtronic", 10),
      volumeContract("ctr-stryker", "vnd-stryker", "Stryker", 25),
    ]
    cogSpendByContract = { "ctr-medtronic": 10_000, "ctr-stryker": 9_000 }
    unitsByContract = { "ctr-medtronic": 100, "ctr-stryker": 90 }

    caseRows = [
      {
        id: "case-1",
        caseNumber: "C-001",
        facilityId: "fac-1",
        surgeonName: "Dr. A",
        primaryCptCode: "27447",
        totalSpend: 5_000,
        totalReimbursement: 8_000,
        dateOfSurgery: new Date("2026-02-15"),
        supplies: [
          { extendedCost: 4_000, contractId: "ctr-medtronic", isOnContract: true, quantity: 4 },
          { extendedCost: 1_000, contractId: "ctr-stryker", isOnContract: true, quantity: 2 },
        ],
      },
      {
        id: "case-2",
        caseNumber: "C-002",
        facilityId: "fac-1",
        surgeonName: "Dr. B",
        primaryCptCode: "27130",
        totalSpend: 6_000,
        totalReimbursement: 9_000,
        dateOfSurgery: new Date("2026-02-20"),
        supplies: [
          { extendedCost: 6_000, contractId: "ctr-medtronic", isOnContract: true, quantity: 6 },
        ],
      },
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-03-31",
    })

    const byId = new Map(report.procedures.map((p) => [p.procedureId, p]))
    expect(byId.get("case-1")!.rebateAllocation).toBeCloseTo(90, 6)
    expect(byId.get("case-2")!.rebateAllocation).toBeCloseTo(60, 6)

    expect(report.summary.totalRebateAllocation).toBeCloseTo(150, 6)

    expect(byId.get("case-1")!.standardMargin).toBe(3_000)
    expect(byId.get("case-1")!.trueMargin).toBeCloseTo(3_090, 6)
    expect(byId.get("case-1")!.effectiveCost).toBeCloseTo(4_910, 6)

    const vById = new Map(report.vendors.map((v) => [v.vendorId, v]))
    expect(vById.get("vnd-medtronic")!.earnedRebate).toBeCloseTo(100, 6)
    expect(vById.get("vnd-stryker")!.earnedRebate).toBeCloseTo(50, 6)
  })

  it("off-contract supplies contribute no rebate", async () => {
    contractRows = [volumeContract("ctr-medtronic", "vnd-medtronic", "Medtronic", 10)]
    cogSpendByContract = { "ctr-medtronic": 1_000 }
    unitsByContract = { "ctr-medtronic": 10 }

    caseRows = [
      {
        id: "case-1",
        caseNumber: "C-001",
        facilityId: "fac-1",
        surgeonName: "Dr. A",
        primaryCptCode: "27447",
        totalSpend: 2_000,
        totalReimbursement: 5_000,
        dateOfSurgery: new Date("2026-02-15"),
        supplies: [
          { extendedCost: 1_000, contractId: "ctr-medtronic", isOnContract: true, quantity: 5 },
          { extendedCost: 1_000, contractId: null, isOnContract: false, quantity: 3 },
        ],
      },
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-03-31",
    })

    expect(report.procedures[0]!.rebateAllocation).toBeCloseTo(50, 6)
    expect(report.summary.totalRebateAllocation).toBeCloseTo(50, 6)
    expect(report.vendors).toHaveLength(1)
    expect(report.vendors[0]!.vendorName).toBe("Medtronic")
  })
})

describe("getTrueMarginReport — Revenue backfill", () => {
  it("fills Revenue from the payor CPT-rate map when totalReimbursement is 0", async () => {
    contractRows = [volumeContract("ctr-medtronic", "vnd-medtronic", "Medtronic", 0)]
    caseRows = [
      {
        id: "case-1",
        caseNumber: "C-1",
        facilityId: "fac-1",
        surgeonName: "Dr. A",
        primaryCptCode: "27447",
        totalSpend: 1000,
        payorClass: "Aetna PPO",
        totalReimbursement: 0,
        dateOfSurgery: new Date("2026-02-01"),
        supplies: [
          { extendedCost: 1000, contractId: "ctr-medtronic", isOnContract: true, quantity: 1 },
        ],
        procedures: [{ cptCode: "27447" }],
      },
    ]
    payorContractRows = [
      { id: "pc-1", payorName: "Aetna", payorType: "commercial", cptRates: [{ cpt: "27447", rate: 12000 }] },
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-28",
    })

    expect(report.procedures[0]!.totalRevenue).toBe(12000)
    expect(report.summary.totalRevenue).toBe(12000)
    expect(report.summary.standardMargin).toBe(11000)
  })

  it("prices a Medicare case from the facility's pooled contract rates, whatever the contract's payor", async () => {
    contractRows = []
    caseRows = [
      {
        id: "case-3",
        caseNumber: "C-3",
        facilityId: "fac-1",
        surgeonName: "Dr. C",
        primaryCptCode: "27447",
        payorClass: "Medicare",
        totalSpend: 1000,
        totalReimbursement: 0,
        dateOfSurgery: new Date("2026-02-01"),
        supplies: [{ extendedCost: 1000, contractId: null, isOnContract: false, quantity: 1 }],
        procedures: [{ cptCode: "27447" }],
      },
    ]
    payorContractRows = [
      { id: "pc-1", payorName: "Aetna", payorType: "commercial", cptRates: [{ cpt: "27447", rate: 12000 }] },
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-28",
    })

    expect(report.summary.totalRevenue).toBe(12000)
  })

  it("keeps the stored reimbursement when it is already set (> 0)", async () => {
    contractRows = []
    caseRows = [
      {
        id: "case-2",
        caseNumber: "C-2",
        facilityId: "fac-1",
        surgeonName: "Dr. B",
        primaryCptCode: "27447",
        totalSpend: 500,
        totalReimbursement: 9000,
        dateOfSurgery: new Date("2026-02-02"),
        supplies: [{ extendedCost: 500, contractId: null, isOnContract: false, quantity: 1 }],
        procedures: [{ cptCode: "27447" }],
      },
    ]
    payorContractRows = [
      { id: "pc-1", payorName: "Aetna", payorType: "commercial", cptRates: [{ cpt: "27447", rate: 12000 }] },
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-28",
    })

    expect(report.summary.totalRevenue).toBe(9000)
  })
})

describe("getTrueMarginReport — summary margin % on priced cases", () => {
  const supply = (extendedCost: number): SupplyRow => ({
    extendedCost,
    contractId: null,
    isOnContract: false,
    quantity: 1,
  })
  const unpriced = (id: string, totalSpend: number): CaseRow => ({
    id,
    caseNumber: id,
    facilityId: "fac-1",
    surgeonName: "Dr. A",
    primaryCptCode: "C9290",
    payorClass: "Medicare",
    totalSpend,
    totalReimbursement: 0,
    dateOfSurgery: new Date("2026-02-01"),
    supplies: [supply(totalSpend)],
    procedures: [],
  })

  it("leaves the spend of unpriced cases out of the summary percentages", async () => {
    contractRows = []
    caseRows = [
      { ...unpriced("priced", 400), totalReimbursement: 1_353 },
      unpriced("u-1", 20_000),
      unpriced("u-2", 18_996.03),
    ]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-28",
    })

    expect(report.summary.totalRevenue).toBe(1_353)
    expect(report.summary.totalDirectCost).toBeCloseTo(39_396.03, 2)
    expect(report.summary.caseCount).toBe(3)
    expect(report.summary.pricedCaseCount).toBe(1)
    expect(report.summary.pricedStandardMargin).toBe(1_353 - 400)
    expect(report.summary.pricedTrueMargin).toBe(1_353 - 400)
    expect(report.summary.standardMargin).toBeCloseTo(1_353 - 39_396.03, 2)
    expect(report.summary.standardMarginPercent).toBeCloseTo(((1_353 - 400) / 1_353) * 100, 6)
    expect(report.summary.trueMarginPercent).toBeCloseTo(((1_353 - 400) / 1_353) * 100, 6)
    expect(report.summary.standardMarginPercent).toBeGreaterThan(0)
    const pricedRow = report.procedures.find((p) => p.procedureId === "priced")!
    expect(report.summary.standardMarginPercent).toBeCloseTo(pricedRow.standardMarginPercent!, 6)
    expect(report.procedures.find((p) => p.procedureId === "u-1")!.standardMarginPercent).toBeNull()
  })

  it("has no summary percentage when no case is priced", async () => {
    contractRows = []
    caseRows = [unpriced("u-1", 500)]

    const report = await getTrueMarginReport({
      facilityId: "fac-1",
      periodStart: "2026-01-01",
      periodEnd: "2026-02-28",
    })

    expect(report.summary.pricedCaseCount).toBe(0)
    expect(report.summary.standardMarginPercent).toBeNull()
    expect(report.summary.trueMarginPercent).toBeNull()
  })
})
