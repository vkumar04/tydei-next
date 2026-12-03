import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { setOpenPeriodSpend } from "@/tests/support/open-period-projection-fake"

type RebateRow = {
  id: string
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date | null
  collectionDate: Date | null
}

type TierShape = {
  id: string
  tierNumber: number
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType: string
  tierName: string | null
}

type TermShape = {
  appliesTo: string
  categories: string[]
  termType: string
  tiers: TierShape[]
}

type ContractShape = {
  id: string
  name: string
  vendorId: string
  totalValue: number
  facilityId: string
  effectiveDate: Date
  expirationDate: Date
  status: string
  contractType: string
  createdAt: Date
  updatedAt: Date
  productCategory: null
  facility: null
  vendor: { id: string; name: string; logoUrl: string | null }
  rebates: RebateRow[]
  terms: TermShape[]
  periods: Array<{ id: string }>
  documents: unknown[]
  contractFacilities: unknown[]
  contractCategories: unknown[]
  createdBy: null
  currentMarketShare: number | null
  complianceRate: number | null
}

type GroupByPeriod = Array<{
  contractId: string
  _sum: { totalSpend: number | null; rebateEarned?: number | null }
}>
type GroupByCogContract = Array<{
  contractId: string | null
  _sum: { extendedPrice: number | null }
}>
type GroupByCogVendor = Array<{
  vendorId: string | null
  _sum: { extendedPrice: number | null }
}>

let contractRows: ContractShape[] = []
let periodGroupBy: GroupByPeriod = []
let cogByContract: GroupByCogContract = []
let cogByVendor: GroupByCogVendor = []
let cogAgg: { _sum: { extendedPrice: number | null } } = {
  _sum: { extendedPrice: 0 },
}
let cogVendorAgg: { _sum: { extendedPrice: number | null } } = {
  _sum: { extendedPrice: 0 },
}
let cogMarketAgg: { _sum: { extendedPrice: number | null } } = {
  _sum: { extendedPrice: 0 },
}
let periodAgg: { _sum: { totalSpend: number | null } } = {
  _sum: { totalSpend: 0 },
}

vi.mock("@/lib/contracts/open-period-projection", async () =>
  (await import("@/tests/support/open-period-projection-fake")).fakeOpenPeriodProjectionModule(),
)

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => contractRows),
      count: vi.fn(async () => contractRows.length),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const found = contractRows.find((c) => c.id === where.id)
        if (!found) throw new Error("not found")
        return found
      }),
    },
    contractPeriod: {
      groupBy: vi.fn(async () => periodGroupBy),
      aggregate: vi.fn(async () => periodAgg),
    },
    cOGRecord: {
      groupBy: vi.fn(async ({ by }: { by: string[] }) => {
        if (by.includes("contractId")) return cogByContract
        if (by.includes("vendorId")) return cogByVendor
        return []
      }),
      aggregate: vi.fn(async ({ where }: { where: { contractId?: string; vendorId?: string } }) => {
        if (where.contractId) return cogAgg
        if (where.vendorId) return cogVendorAgg
        return cogMarketAgg
      }),
    },
    rebate: {
      groupBy: vi.fn(async () => []),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

import { getContracts } from "@/lib/actions/contracts/list"
import { getContract } from "@/lib/actions/contracts/get-contract"
import { getRebateOpportunities } from "@/lib/actions/rebate-optimizer"
import { pickThresholdMetric } from "@/lib/contracts/tier-metric"
import { mapRebateRowsToLedger } from "@/components/contracts/contract-transactions-display"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"

function makeContract(overrides: Partial<ContractShape> = {}): ContractShape {
  const today = new Date()
  return {
    id: "c-1",
    name: "Parity Test Contract",
    vendorId: "v-1",
    totalValue: 1_000_000,
    facilityId: "fac-test",
    effectiveDate: new Date(today.getFullYear() - 1, 0, 1),
    expirationDate: new Date(today.getFullYear() + 1, 11, 31),
    status: "active",
    contractType: "usage",
    createdAt: today,
    updatedAt: today,
    productCategory: null,
    facility: null,
    vendor: { id: "v-1", name: "TestVendor", logoUrl: null },
    rebates: [],
    terms: [],
    periods: [],
    documents: [],
    contractFacilities: [],
    contractCategories: [],
    createdBy: null,
    currentMarketShare: null,
    complianceRate: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setOpenPeriodSpend((c) =>
    cogByVendor
      .filter((r) => r.vendorId === c.vendorId)
      .reduce((sum, r) => sum + Number(r._sum.extendedPrice ?? 0), 0),
  )
  contractRows = []
  periodGroupBy = []
  cogByContract = []
  cogByVendor = []
  cogAgg = { _sum: { extendedPrice: 0 } }
  cogVendorAgg = { _sum: { extendedPrice: 0 } }
  cogMarketAgg = { _sum: { extendedPrice: 0 } }
  periodAgg = { _sum: { totalSpend: 0 } }
})

afterEach(() => {
  vi.useRealTimers()
})

describe("contracts list vs detail parity", () => {
  it("list row rebateEarned equals detail rebateEarned (both lifetime)", async () => {
    const today = new Date()
    const thisYear = today.getFullYear()

    const rebates: RebateRow[] = [
      {
        id: "r-1",
        rebateEarned: 58660,
        rebateCollected: 58660,
        payPeriodEnd: new Date(thisYear, today.getMonth(), 1),
        collectionDate: new Date(thisYear, today.getMonth(), 15),
      },
    ]
    contractRows = [
      makeContract({
        id: "c-parity",
        totalValue: 4_467_188,
        rebates,
      }),
    ]
    periodGroupBy = [
      { contractId: "c-parity", _sum: { totalSpend: 1_536_659 } },
    ]
    periodAgg = { _sum: { totalSpend: 1_536_659 } }

    const list = await getContracts({ facilityId: "fac-test" } as Parameters<typeof getContracts>[0])
    const row = list.contracts.find((c) => c.id === "c-parity") as
      | { rebateEarned?: number; rebateCollected?: number; currentSpend?: number }
      | undefined
    expect(row).toBeDefined()

    const detail = (await getContract("c-parity")) as {
      rebateEarned: number
      rebateCollected: number
      currentSpend: number
    }

    expect(Number(row!.rebateEarned ?? 0)).toBe(Number(detail.rebateEarned))
    expect(Number(row!.rebateCollected ?? 0)).toBe(Number(detail.rebateCollected))
    expect(Number(row!.currentSpend ?? 0)).toBe(Number(detail.currentSpend))
  })

  it("stays in parity across year boundary", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2025-12-31T23:59:00Z"))

    const rebates: RebateRow[] = [
      {
        id: "r-2025",
        rebateEarned: 10_000,
        rebateCollected: 10_000,
        payPeriodEnd: new Date("2025-12-30T00:00:00Z"),
        collectionDate: new Date("2025-12-30T00:00:00Z"),
      },
    ]
    contractRows = [makeContract({ id: "c-ny", rebates })]

    const decList = await getContracts({ facilityId: "fac-test" } as Parameters<typeof getContracts>[0])
    const decRow = decList.contracts.find((c) => c.id === "c-ny") as
      | { rebateEarned?: number }
      | undefined
    const decDetail = (await getContract("c-ny")) as { rebateEarned: number }
    expect(Number(decRow!.rebateEarned ?? 0)).toBe(Number(decDetail.rebateEarned))

    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"))

    const janList = await getContracts({ facilityId: "fac-test" } as Parameters<typeof getContracts>[0])
    const janRow = janList.contracts.find((c) => c.id === "c-ny") as
      | { rebateEarned?: number }
      | undefined
    const janDetail = (await getContract("c-ny")) as { rebateEarned: number }
    expect(Number(janRow!.rebateEarned ?? 0)).toBe(Number(janDetail.rebateEarned))
  })

  it("matches the Charles iMessage 2026-04-20 report", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-20T16:00:00Z"))
    const today = new Date()
    const thisYear = today.getFullYear()

    const rebates: RebateRow[] = [
      {
        id: "r-charles",
        rebateEarned: 58_660,
        rebateCollected: 58_660,
        payPeriodEnd: new Date(thisYear, 0, 31),
        collectionDate: new Date(thisYear, 1, 15),
      },
    ]
    contractRows = [
      makeContract({
        id: "c-charles",
        name: "Charles Report Contract",
        totalValue: 4_467_188,
        rebates,
      }),
    ]
    periodGroupBy = [
      { contractId: "c-charles", _sum: { totalSpend: 1_536_659 } },
    ]
    periodAgg = { _sum: { totalSpend: 1_536_659 } }

    const list = await getContracts({ facilityId: "fac-test" } as Parameters<typeof getContracts>[0])
    const row = list.contracts.find((c) => c.id === "c-charles") as {
      rebateEarned?: number
      rebateCollected?: number
      currentSpend?: number
    }
    const detail = (await getContract("c-charles")) as {
      rebateEarned: number
      rebateEarnedYTD: number
      rebateCollected: number
      currentSpend: number
    }

    expect(Number(row.rebateEarned ?? 0)).toBe(Number(detail.rebateEarned))
    expect(Number(row.rebateCollected ?? 0)).toBe(Number(detail.rebateCollected))
    expect(Number(row.currentSpend ?? 0)).toBe(Number(detail.currentSpend))

    expect(Number(detail.rebateEarned)).toBe(58_660)
    expect(Number(detail.rebateEarnedYTD)).toBe(58_660)
    expect(Number(detail.rebateCollected)).toBe(58_660)
    expect(Number(detail.currentSpend)).toBe(1_536_659)
  })

  it("list (getRebateOpportunities) and detail qualifier agree on current tier for market-share contract", async () => {
    const msTiers: TierShape[] = [
      {
        id: "t-ms-1",
        tierNumber: 1,
        spendMin: 10,
        spendMax: 50,
        rebateValue: 0.10,
        rebateType: "percent_of_spend",
        tierName: null,
      },
      {
        id: "t-ms-2",
        tierNumber: 2,
        spendMin: 50,
        spendMax: 100,
        rebateValue: 0.15,
        rebateType: "percent_of_spend",
        tierName: null,
      },
      {
        id: "t-ms-3",
        tierNumber: 3,
        spendMin: 100,
        spendMax: null,
        rebateValue: 0.20,
        rebateType: "percent_of_spend",
        tierName: null,
      },
    ]

    const msContract = makeContract({
      id: "c-ms",
      name: "Market Share Parity Contract",
      vendorId: "v-ms",
      vendor: { id: "v-ms", name: "MSVendor", logoUrl: null },
      status: "active",
      currentMarketShare: 92.6,
      complianceRate: null,
      terms: [
        {
          appliesTo: "all",
          categories: [],
          termType: "market_share",
          tiers: msTiers,
        },
      ],
    })

    contractRows = [msContract]
    cogByVendor = [{ vendorId: "v-ms", _sum: { extendedPrice: 200_000 } }]
    cogVendorAgg = { _sum: { extendedPrice: 92_600 } }
    cogMarketAgg = { _sum: { extendedPrice: 100_000 } }

    const opportunities = await getRebateOpportunities("fac-test")
    const opp = opportunities.find((o) => o.contractId === "c-ms")
    expect(opp).toBeDefined()
    const listCurrentTier = opp!.currentTier

    const term = msContract.terms[0]
    const metric = pickThresholdMetric(term.termType, {
      currentSpend: 200_000,
      currentMarketShare: msContract.currentMarketShare,
      complianceRate: msContract.complianceRate,
      currentVolume: null,
    })
    const sorted = [...term.tiers].sort((a, b) => a.spendMin - b.spendMin)
    let detailCurrentTier = 0
    for (let i = 0; i < sorted.length; i++) {
      if (metric >= sorted[i].spendMin) detailCurrentTier = sorted[i].tierNumber
    }

    expect(listCurrentTier).toBe(2)
    expect(detailCurrentTier).toBe(2)
    expect(listCurrentTier).toBe(detailCurrentTier)
  })
})

describe("Transactions tab summary cards vs canonical helpers (W2.A.3)", () => {
  it("mapRebateRowsToLedger → sumEarned/Collected matches canonical helpers on mixed past/future/collected rows", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-04-22T12:00:00Z"))

    const rawRebates = [
      {
        id: "r-closed-collected",
        rebateEarned: 5_698.84,
        rebateCollected: 4_388.11,
        payPeriodStart: "2025-07-01T00:00:00.000Z",
        payPeriodEnd: "2025-09-30T00:00:00.000Z",
        collectionDate: "2025-11-13T00:00:00.000Z",
        notes: null,
      },
      {
        id: "r-closed-uncollected",
        rebateEarned: 4_786.80,
        rebateCollected: 0,
        payPeriodStart: "2025-04-01T00:00:00.000Z",
        payPeriodEnd: "2026-03-31T00:00:00.000Z",
        collectionDate: null,
        notes: null,
      },
      {
        id: "r-future",
        rebateEarned: 2_794.13,
        rebateCollected: 0,
        payPeriodStart: "2026-04-01T00:00:00.000Z",
        payPeriodEnd: "2026-06-30T00:00:00.000Z",
        collectionDate: null,
        notes: null,
      },
      {
        id: "r-small-collected",
        rebateEarned: 2.5,
        rebateCollected: 2.0,
        payPeriodStart: "2025-04-01T00:00:00.000Z",
        payPeriodEnd: "2025-05-01T00:00:00.000Z",
        collectionDate: "2025-05-15T00:00:00.000Z",
        notes: null,
      },
      {
        id: "r-oob-collection",
        rebateEarned: 0,
        rebateCollected: 500,
        payPeriodStart: "2026-02-01T00:00:00.000Z",
        payPeriodEnd: "2026-02-01T00:00:00.000Z",
        collectionDate: "2026-02-01T00:00:00.000Z",
        notes: "[out-of-band]",
      },
    ]

    const today = new Date()
    const serverFiltered = rawRebates.filter(
      (r) => new Date(r.payPeriodEnd).getTime() <= today.getTime(),
    )

    const rows = mapRebateRowsToLedger(serverFiltered)

    const tabEarnedLifetime = sumEarnedRebatesLifetime(
      rows.map((r) => ({
        payPeriodEnd: r.periodEnd,
        rebateEarned: r.rebateEarned,
      })),
    )
    const tabCollected = sumCollectedRebates(
      rows.map((r) => ({
        collectionDate: r.collectionDate,
        rebateCollected: r.rebateCollected,
      })),
    )

    const oracleEarnedLifetime = sumEarnedRebatesLifetime(serverFiltered)
    const oracleCollected = sumCollectedRebates(serverFiltered)

    expect(tabEarnedLifetime).toBeCloseTo(oracleEarnedLifetime, 2)
    expect(tabCollected).toBeCloseTo(oracleCollected, 2)

    expect(tabEarnedLifetime).toBeCloseTo(10_488.14, 2)
    expect(tabCollected).toBeCloseTo(4_890.11, 2)

    vi.useRealTimers()
  })
})
