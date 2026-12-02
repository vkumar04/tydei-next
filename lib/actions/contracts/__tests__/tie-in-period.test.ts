import { describe, it, expect, vi, beforeEach } from "vitest"

type FakeTier = {
  id: string
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
  fixedRebateAmount: number | null
  reducedPrice: number | null
  priceReductionPercent: number | null
}

type FakeTerm = {
  id: string
  termType: string
  rebateMethod: string | null
  boundaryRule: string | null
  appliesTo: string | null
  categories: string[] | null
  referenceNumbers: string[] | null
  baselineType: string | null
  negotiatedBaseline: number | null
  growthOnly: boolean | null
  cptCodes: string[] | null
  fixedRebatePerOccurrence: number | null
  marketShareVendorId: string | null
  marketShareCategory: string | null
  periodCap: number | null
  groupedReferenceNumbers: string[] | null
  priceReductionTrigger: string | null
  createdAt: Date
  tiers: FakeTier[]
}

type FakeCapitalLineItem = {
  id: string
  description: string
  itemNumber: string | null
  serialNumber: string | null
  contractTotal: number
  initialSales: number | null
  interestRate: number | null
  termMonths: number | null
  paymentType: string
  paymentCadence: string
  createdAt: Date
}

type FakeContract = {
  id: string
  name: string
  vendorId: string
  contractType: string
  effectiveDate: Date
  expirationDate: Date
  terms: FakeTerm[]
  capitalLineItems: FakeCapitalLineItem[]
} | null

let contractFixture: FakeContract = null
let cogFixture: Array<{
  inventoryNumber: string
  category: string | null
  quantity: number
  unitCost: number
  extendedPrice: number
  transactionDate: Date
}> = []

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUnique: vi.fn(async () => contractFixture),
    },
    cOGRecord: {
      findMany: vi.fn(async () => cogFixture),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1" },
    user: { id: "user-1" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: (id: string) => ({ id }),
}))

import { getTieInCapitalForContractPeriod } from "@/lib/actions/contracts/tie-in-period"

function makeTier(overrides: Partial<FakeTier>): FakeTier {
  return {
    id: "tier-x",
    tierNumber: 1,
    tierName: null,
    spendMin: 0,
    spendMax: null,
    rebateValue: 0,
    rebateType: "percent_of_spend",
    fixedRebateAmount: null,
    reducedPrice: null,
    priceReductionPercent: null,
    ...overrides,
  }
}

function makeSpendTerm(tiers: FakeTier[]): FakeTerm {
  return {
    id: "term-1",
    termType: "spend_rebate",
    rebateMethod: "cumulative",
    boundaryRule: "exclusive",
    appliesTo: null,
    categories: null,
    referenceNumbers: null,
    baselineType: null,
    negotiatedBaseline: null,
    growthOnly: false,
    cptCodes: null,
    fixedRebatePerOccurrence: null,
    marketShareVendorId: null,
    marketShareCategory: null,
    periodCap: null,
    groupedReferenceNumbers: null,
    priceReductionTrigger: null,
    createdAt: new Date("2026-01-01"),
    tiers,
  }
}

function makeCapitalItem(
  overrides: Partial<FakeCapitalLineItem>,
): FakeCapitalLineItem {
  return {
    id: "cli-1",
    description: "Imaging system",
    itemNumber: null,
    serialNumber: null,
    contractTotal: 120_000,
    initialSales: 0,
    interestRate: 0,
    termMonths: 12,
    paymentType: "fixed",
    paymentCadence: "monthly",
    createdAt: new Date("2026-01-01"),
    ...overrides,
  }
}

describe("getTieInCapitalForContractPeriod", () => {
  beforeEach(() => {
    contractFixture = null
    cogFixture = []
  })

  it("single-line capital + sufficient rebate → shortfall = 0, schedule entry returned", async () => {
    contractFixture = {
      id: "c-1",
      name: "Tie-in c-1",
      vendorId: "v-1",
      contractType: "tie_in",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
      terms: [
        makeSpendTerm([
          makeTier({
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.5,
          }),
        ]),
      ],
      capitalLineItems: [
        makeCapitalItem({
          contractTotal: 120_000,
          interestRate: 0,
          termMonths: 12,
        }),
      ],
    }
    cogFixture = [
      {
        inventoryNumber: "SKU-A",
        category: null,
        quantity: 1,
        unitCost: 1_000_000,
        extendedPrice: 1_000_000,
        transactionDate: new Date("2026-02-01"),
      },
    ]
    const r = await getTieInCapitalForContractPeriod({
      contractId: "c-1",
      periodNumber: 1,
    })
    expect(r.result).not.toBeNull()
    expect(r.result?.type).toBe("TIE_IN_CAPITAL")
    expect(r.result?.amortizationEntry).not.toBeNull()
    expect(r.result?.amortizationEntry?.amortizationDue).toBeCloseTo(10_000, 2)
    expect(r.result?.trueUpAdjustment).toBeLessThanOrEqual(0)
    expect(
      r.result?.warnings.some((w) => w.includes("carried forward")),
    ).toBe(false)
    expect(r.perLine).toHaveLength(1)
    expect(r.perLine[0]?.lineItemId).toBe("cli-1")
    expect(r.totalScheduledAmortizationDue).toBeCloseTo(10_000, 2)
    expect(r.totalShortfall).toBe(0)
  })

  it("single-line capital + insufficient rebate (CARRY_FORWARD) → shortfall warning emitted", async () => {
    contractFixture = {
      id: "c-1",
      name: "Tie-in c-1",
      vendorId: "v-1",
      contractType: "tie_in",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
      terms: [
        makeSpendTerm([
          makeTier({
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.01,
          }),
        ]),
      ],
      capitalLineItems: [
        makeCapitalItem({
          contractTotal: 120_000,
          interestRate: 0,
          termMonths: 12,
        }),
      ],
    }
    cogFixture = [
      {
        inventoryNumber: "SKU-A",
        category: null,
        quantity: 1,
        unitCost: 50_000,
        extendedPrice: 50_000,
        transactionDate: new Date("2026-02-01"),
      },
    ]
    const r = await getTieInCapitalForContractPeriod({
      contractId: "c-1",
      periodNumber: 1,
    })
    expect(r.result).not.toBeNull()
    expect(r.result?.trueUpAdjustment).toBeGreaterThan(0)
    expect(
      r.result?.warnings.some((w) => w.includes("carried forward")),
    ).toBe(true)
  })

  it("multi-line capital → per-line breakdown + aggregated totals", async () => {
    contractFixture = {
      id: "c-1",
      name: "Tie-in c-1",
      vendorId: "v-1",
      contractType: "tie_in",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
      terms: [
        makeSpendTerm([
          makeTier({ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0.5 }),
        ]),
      ],
      capitalLineItems: [
        makeCapitalItem({ id: "cli-1", contractTotal: 120_000, termMonths: 12 }),
        makeCapitalItem({
          id: "cli-2",
          description: "Second device",
          contractTotal: 60_000,
          termMonths: 12,
        }),
      ],
    }
    cogFixture = [
      {
        inventoryNumber: "SKU-A",
        category: null,
        quantity: 1,
        unitCost: 1_000_000,
        extendedPrice: 1_000_000,
        transactionDate: new Date("2026-02-01"),
      },
    ]
    const r = await getTieInCapitalForContractPeriod({ contractId: "c-1" })
    expect(r.result).not.toBeNull()
    expect(r.perLine).toHaveLength(2)
    expect(r.perLine[0]?.lineItemId).toBe("cli-1")
    expect(r.perLine[1]?.lineItemId).toBe("cli-2")
    expect(r.totalScheduledAmortizationDue).toBeCloseTo(15_000, 2)
    expect(r.perLine[0]?.engineResult.trueUpAdjustment).toBeLessThanOrEqual(0)
    expect(r.perLine[1]?.engineResult.trueUpAdjustment).toBeLessThanOrEqual(0)
    expect(r.totalShortfall).toBe(0)
    expect(r.result).toStrictEqual(r.perLine[0]?.engineResult)
    expect(r.diagnostics.skipReason).toBeUndefined()
  })

  it("multi-line mixed: line A fully rebated, line B has shortfall → totalShortfall reflects only the deficit line", async () => {
    contractFixture = {
      id: "c-1",
      name: "Tie-in c-1",
      vendorId: "v-1",
      contractType: "tie_in",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
      terms: [
        makeSpendTerm([
          makeTier({
            tierNumber: 1,
            spendMin: 0,
            spendMax: null,
            rebateValue: 0.01,
          }),
        ]),
      ],
      capitalLineItems: [
        makeCapitalItem({
          id: "cli-A",
          description: "Cheap device",
          contractTotal: 12_000,
          interestRate: 0,
          termMonths: 12,
        }),
        makeCapitalItem({
          id: "cli-B",
          description: "Expensive device",
          contractTotal: 120_000,
          interestRate: 0,
          termMonths: 12,
        }),
      ],
    }
    cogFixture = [
      {
        inventoryNumber: "SKU-A",
        category: null,
        quantity: 1,
        unitCost: 100_000,
        extendedPrice: 100_000,
        transactionDate: new Date("2026-02-01"),
      },
    ]
    const r = await getTieInCapitalForContractPeriod({
      contractId: "c-1",
      periodNumber: 1,
    })
    expect(r.perLine).toHaveLength(2)
    expect(r.perLine[0]?.engineResult.trueUpAdjustment).toBeCloseTo(0, 2)
    expect(r.perLine[1]?.engineResult.trueUpAdjustment).toBeCloseTo(9_000, 2)
    expect(r.totalShortfall).toBeCloseTo(9_000, 2)
    expect(r.totalScheduledAmortizationDue).toBeCloseTo(11_000, 2)
    expect(r.totalRebateApplied).toBeCloseTo(2_000, 2)
    expect(r.warnings.some((w) => w.includes("carried forward"))).toBe(true)
  })

  it("zero capital line items → returns empty perLine and skipReason", async () => {
    contractFixture = {
      id: "c-1",
      name: "Tie-in c-1",
      vendorId: "v-1",
      contractType: "tie_in",
      effectiveDate: new Date("2026-01-01"),
      expirationDate: new Date("2026-12-31"),
      terms: [
        makeSpendTerm([
          makeTier({ tierNumber: 1, spendMin: 0, spendMax: null, rebateValue: 0.05 }),
        ]),
      ],
      capitalLineItems: [],
    }
    const r = await getTieInCapitalForContractPeriod({ contractId: "c-1" })
    expect(r.result).toBeNull()
    expect(r.perLine).toEqual([])
    expect(r.totalScheduledAmortizationDue).toBe(0)
    expect(r.totalShortfall).toBe(0)
    expect(r.totalRemainingBalance).toBe(0)
    expect(r.diagnostics.skipReason).toMatch(/no ContractCapitalLineItem rows/)
  })
})
