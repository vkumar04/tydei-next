import { beforeEach, describe, expect, it, vi } from "vitest"

type CogRow = {
  transactionDate: Date
  extendedPrice: number
  quantity: number
  category: string
  vendorItemNo: string
  vendorId: string
  contractId: string | null
}

type CogWhere = {
  contractId?: string
  vendorId?: { in: string[] }
  transactionDate?: { gte?: Date; lte?: Date }
}

const { cogFindManyMock, contractFindManyMock } = vi.hoisted(() => ({
  cogFindManyMock: vi.fn(),
  contractFindManyMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    cOGRecord: {
      findMany: cogFindManyMock,
      groupBy: vi.fn(async () => [{ category: "Spine" }]),
    },
    rebate: { findMany: vi.fn(async () => []) },
    contractPricing: { findMany: vi.fn(async () => []) },
    contract: { findMany: contractFindManyMock },
  },
}))

vi.mock("@/lib/categories/resolve", () => ({
  loadConfirmedCategoryMap: vi.fn(async () => new Map<string, string>()),
  applyConfirmedCategoryMapToNames: (names: string[]) => names,
}))

import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import { loadFacilityOptimizerContracts } from "@/lib/rebate-optimizer/facility-opportunities"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

const AS_OF = new Date("2025-05-15T12:00:00Z")

const ROWS: CogRow[] = [
  {
    transactionDate: new Date("2025-04-10T00:00:00Z"),
    extendedPrice: 40_000,
    quantity: 4,
    category: "Spine",
    vendorItemNo: "SKU-1",
    vendorId: "v-1",
    contractId: "c-past",
  },
  {
    transactionDate: new Date("2025-06-01T00:00:00Z"),
    extendedPrice: 90_000,
    quantity: 9,
    category: "Spine",
    vendorItemNo: "SKU-1",
    vendorId: "v-1",
    contractId: "c-past",
  },
]

function rowsWhere(where: CogWhere): CogRow[] {
  return ROWS.filter((r) => {
    if (where.contractId && r.contractId !== where.contractId) return false
    if (where.vendorId && !where.vendorId.in.includes(r.vendorId)) return false
    const d = where.transactionDate
    if (d?.gte && r.transactionDate < d.gte) return false
    if (d?.lte && r.transactionDate > d.lte) return false
    return true
  })
}

const tier = (tierNumber: number, spendMin: number, rebateValue: number) => ({
  id: `tier-${tierNumber}-${spendMin}`,
  termId: "t",
  tierNumber,
  tierName: null,
  spendMin,
  spendMax: null,
  volumeMin: null,
  volumeMax: null,
  marketShareMin: null,
  marketShareMax: null,
  rebateType: "percent_of_spend",
  rebateValue,
})

const contract = {
  id: "c-past",
  name: "Past As-Of",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: [],
  status: "active",
  effectiveDate: new Date("2024-01-01T00:00:00Z"),
  expirationDate: new Date("2028-12-31T00:00:00Z"),
  productCategory: { name: "Spine" },
  contractFacilities: [],
  terms: [
    {
      id: "t-spend",
      termType: "spend_rebate",
      termName: "Spend",
      appliesTo: "all_products",
      categories: [],
      evaluationPeriod: "quarterly",
      rebateMethod: "cumulative",
      effectiveStart: null,
      effectiveEnd: null,
      growthOnly: false,
      spendBaseline: null,
      tiers: [tier(1, 0, 0.02), tier(2, 100_000, 0.04)],
    },
    {
      id: "t-share",
      termType: "market_share",
      termName: "Share",
      appliesTo: "all_products",
      categories: [],
      evaluationPeriod: "quarterly",
      rebateMethod: "cumulative",
      effectiveStart: null,
      effectiveEnd: null,
      growthOnly: false,
      spendBaseline: null,
      tiers: [tier(1, 0, 0.01), tier(2, 60, 0.02)],
    },
  ],
} as unknown as AccrualContract

beforeEach(() => {
  vi.clearAllMocks()
  cogFindManyMock.mockImplementation(async ({ where }: { where: CogWhere }) => rowsWhere(where))
  contractFindManyMock.mockResolvedValue([])
})

describe("an explicit past asOf is honored end to end", () => {
  it("bounds the timeline's COG reads and the open period at asOf", async () => {
    const timeline = await buildAccrualTimelineForContract(contract, "fac-1", { asOf: AS_OF, spendBasis: "accrual" })

    const upperBounds = (cogFindManyMock.mock.calls as Array<[{ where: CogWhere }]>)
      .map(([arg]) => arg.where.transactionDate?.lte)
      .filter((d): d is Date => d instanceof Date)
    expect(upperBounds.length).toBeGreaterThan(0)
    for (const lte of upperBounds) expect(lte.getTime()).toBeLessThanOrEqual(AS_OF.getTime())

    const open = timeline.openPeriods.find((p) => p.termId === "t-spend")!
    expect(open.periodStart).toBe("2025-04-01T00:00:00.000Z")
    expect(open.qualifyingSpend).toBe(40_000)
    expect(open.tierAchieved).toBe(1)
    expect(open.projected).toBeCloseTo(0.02 * 40_000, 6)
  })

  it("lists each evaluation period in the term's own contract year, with the engine's tier", async () => {
    const spendTerm = contract.terms[0]!
    const annual = {
      ...contract,
      effectiveDate: new Date("2023-06-07T00:00:00Z"),
      terms: [
        {
          ...spendTerm,
          evaluationPeriod: "annual",
          effectiveStart: new Date("2023-06-07T00:00:00Z"),
          tiers: [tier(1, 10_000, 0.02), tier(2, 100_000, 0.04)],
        },
      ],
    } as unknown as AccrualContract
    const timeline = await buildAccrualTimelineForContract(annual, "fac-1", {
      asOf: new Date("2025-07-15T12:00:00Z"),
      spendBasis: "accrual",
    })
    expect(
      timeline.tierPeriods.map((p) => [
        p.periodStart.slice(0, 10),
        p.periodEnd.slice(0, 10),
        p.tierSpend,
        p.tierAchieved,
        p.open,
      ]),
    ).toEqual([
      ["2023-06-01", "2024-05-31", 0, 0, false],
      ["2024-06-01", "2025-05-31", 40_000, 1, false],
      ["2025-06-01", "2026-05-31", 90_000, 1, true],
    ])
  })

  it("scopes the optimizer's in-force contract filter to asOf", async () => {
    await loadFacilityOptimizerContracts("fac-1", { withTieredTerm: true, asOf: AS_OF })
    const where = contractFindManyMock.mock.calls[0]![0].where as {
      expirationDate: { gt: Date }
    }
    expect(where.expirationDate.gt.toISOString()).toBe("2025-05-14T12:00:00.000Z")
  })
})
