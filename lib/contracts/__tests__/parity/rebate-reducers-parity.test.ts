import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  sumEarnedRebatesInWindow,
  sumEarnedRebatesLifetime,
  sumEarnedRebatesYTD,
  type EarnedRebateLike,
} from "@/lib/contracts/rebate-earned-filter"
import {
  sumCollectedRebates,
  sumCollectedRebatesInWindow,
  type CollectedRebateLike,
} from "@/lib/contracts/rebate-collected-filter"
import { getPeriodRangeStart } from "@/lib/dates/period-range"
import {
  sumDisplayedCollected,
  type PeriodRow,
} from "@/lib/contracts/transactions-display"

const TODAY = new Date("2026-04-19T12:00:00Z")
const FIXTURE_CONTRACT_ID = "c-parity"

type Row = {
  id: string
  rebateEarned: number
  rebateCollected: number
  payPeriodEnd: Date | null
  collectionDate: Date | null
}

const FIXTURE: Row[] = [
  {
    id: "r-prior-year-closed",
    rebateEarned: 500,
    rebateCollected: 400,
    payPeriodEnd: new Date("2025-06-30"),
    collectionDate: new Date("2025-07-15"),
  },
  {
    id: "r-ytd-closed",
    rebateEarned: 300,
    rebateCollected: 0,
    payPeriodEnd: new Date("2026-02-15"),
    collectionDate: null,
  },
  {
    id: "r-future-but-collected",
    rebateEarned: 999,
    rebateCollected: 100,
    payPeriodEnd: new Date("2026-09-30"),
    collectionDate: new Date("2026-03-01"),
  },
  {
    id: "r-null-period",
    rebateEarned: 50,
    rebateCollected: 0,
    payPeriodEnd: null,
    collectionDate: null,
  },
  {
    id: "r-ytd-uncollected",
    rebateEarned: 200,
    rebateCollected: 0,
    payPeriodEnd: new Date("2026-03-31"),
    collectionDate: null,
  },
  {
    id: "r-adjustment",
    rebateEarned: 0,
    rebateCollected: 75,
    payPeriodEnd: new Date("2024-12-31"),
    collectionDate: new Date("2026-01-05"),
  },
]

const EXPECTED_EARNED_LIFETIME = 1000
const EXPECTED_EARNED_YTD = 500
const EXPECTED_COLLECTED = 575

let contractRow: {
  id: string
  vendorId: string
  facilityId: string
  rebates: Row[]
  periods: Array<{ id: string }>
  terms: never[]
} | null = null

function withinPayPeriod(
  row: Row,
  window: { gte?: Date; lte?: Date } | undefined,
): boolean {
  if (!window) return true
  if (row.payPeriodEnd === null) return false
  if (window.gte && row.payPeriodEnd < window.gte) return false
  if (window.lte && row.payPeriodEnd > window.lte) return false
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findUniqueOrThrow: vi.fn(async () => {
        if (!contractRow) throw new Error("not found")
        return contractRow
      }),
      findMany: vi.fn(async () => []),
      groupBy: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      aggregate: vi.fn(async () => ({
        _sum: { totalValue: 0, annualValue: 0 },
      })),
    },
    contractPeriod: {
      findFirst: vi.fn(async () => null),
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
      groupBy: vi.fn(async () => []),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async () => []),
    },
    rebate: {
      findMany: vi.fn(async () => FIXTURE),
      aggregate: vi.fn(
        async (args: {
          where?: { payPeriodEnd?: { gte?: Date; lte?: Date } }
        }) => ({
          _sum: {
            rebateEarned: FIXTURE.filter((r) =>
              withinPayPeriod(r, args.where?.payPeriodEnd),
            ).reduce((s, r) => s + r.rebateEarned, 0),
          },
        }),
      ),
    },
    alert: {
      findMany: vi.fn(async () => []),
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
  contractOwnershipWhere: vi.fn((id: string, _fid: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({
  serialize: <T,>(x: T) => x,
}))

beforeEach(() => {
  vi.clearAllMocks()
  contractRow = null
})

describe("parity: canonical reducer sanity", () => {
  it("canonical helpers return the hand-computed totals for FIXTURE", () => {
    expect(sumEarnedRebatesLifetime(FIXTURE, TODAY)).toBe(
      EXPECTED_EARNED_LIFETIME,
    )
    expect(sumEarnedRebatesYTD(FIXTURE, TODAY)).toBe(EXPECTED_EARNED_YTD)
    expect(sumCollectedRebates(FIXTURE)).toBe(EXPECTED_COLLECTED)
  })

  it("windowed helpers reduce to lifetime / YTD at their bounds", () => {
    expect(sumEarnedRebatesInWindow(FIXTURE, null, TODAY)).toBe(
      EXPECTED_EARNED_LIFETIME,
    )
    expect(
      sumEarnedRebatesInWindow(
        FIXTURE,
        getPeriodRangeStart("ytd", TODAY),
        TODAY,
      ),
    ).toBe(EXPECTED_EARNED_YTD)
    expect(sumCollectedRebatesInWindow(FIXTURE, null, TODAY)).toBe(
      EXPECTED_COLLECTED,
    )
  })
})

describe("parity: invariants between reducers", () => {
  it("Earned lifetime >= Earned YTD (lifetime is a strict superset)", () => {
    expect(sumEarnedRebatesLifetime(FIXTURE, TODAY)).toBeGreaterThanOrEqual(
      sumEarnedRebatesYTD(FIXTURE, TODAY),
    )
  })

  it("Earned lifetime >= Collected (for rows whose payPeriodEnd <= today)", () => {
    const closedOnly = FIXTURE.filter((r) => {
      if (r.payPeriodEnd == null) return false
      return r.payPeriodEnd <= TODAY
    })
    const earnedClosed = sumEarnedRebatesLifetime(closedOnly, TODAY)
    const collectedClosed = sumCollectedRebates(closedOnly)
    expect(earnedClosed).toBeGreaterThanOrEqual(collectedClosed)
  })
})

describe("parity: Earned YTD across surfaces", () => {
  it("canonical helper: sumEarnedRebatesYTD(FIXTURE, TODAY)", () => {
    expect(sumEarnedRebatesYTD(FIXTURE, TODAY)).toBe(EXPECTED_EARNED_YTD)
  })

  it("surface: getContract(id).rebateEarnedYTD", async () => {
    const { getContract } = await import("@/lib/actions/contracts/get-contract")
    contractRow = {
      id: FIXTURE_CONTRACT_ID,
      vendorId: "v-parity",
      facilityId: "fac-test",
      rebates: FIXTURE,
      periods: [],
      terms: [],
    }
    const result = (await getContract(FIXTURE_CONTRACT_ID)) as {
      rebateEarnedYTD: number
    }
    const runtimeToday = new Date()
    const expected = sumEarnedRebatesYTD(
      FIXTURE as readonly EarnedRebateLike[],
      runtimeToday,
    )
    expect(result.rebateEarnedYTD).toBe(expected)
  })

  it("surface: facility dashboard Rebates KPI equals the contracts-page Rebates Earned (YTD)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(TODAY)
    try {
      const { getDashboardKPISummary } = await import(
        "@/lib/actions/dashboard/kpi"
      )
      const { getContractStats } = await import(
        "@/lib/actions/contracts/stats"
      )
      const kpi = await getDashboardKPISummary()
      const stats = await getContractStats()
      expect(kpi.totalRebatesEarnedYTD).toBe(EXPECTED_EARNED_YTD)
      expect(stats.totalRebates).toBe(EXPECTED_EARNED_YTD)
      expect(kpi.totalRebatesEarnedYTD).toBe(stats.totalRebates)
      expect(kpi.totalRebatesEarnedLifetime).toBe(EXPECTED_EARNED_LIFETIME)
      expect(kpi.totalRebatesCollectedLifetime).toBe(EXPECTED_COLLECTED)
      expect(kpi.totalRebatesCollectedYTD).toBe(175)
      expect(kpi.rebateCollectionRateYTD).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("parity: Collected across surfaces", () => {
  it("canonical helper: sumCollectedRebates(FIXTURE)", () => {
    expect(sumCollectedRebates(FIXTURE)).toBe(EXPECTED_COLLECTED)
  })

  it("surface: getContract(id).rebateCollected", async () => {
    const { getContract } = await import("@/lib/actions/contracts/get-contract")
    contractRow = {
      id: FIXTURE_CONTRACT_ID,
      vendorId: "v-parity",
      facilityId: "fac-test",
      rebates: FIXTURE,
      periods: [],
      terms: [],
    }
    const result = (await getContract(FIXTURE_CONTRACT_ID)) as {
      rebateCollected: number
    }
    expect(result.rebateCollected).toBe(EXPECTED_COLLECTED)
  })

  it("surface: Transactions tab summary (sumDisplayedCollected)", () => {
    const rows: PeriodRow[] = FIXTURE.map((r) => ({
      id: r.id,
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      totalSpend: 0,
      rebateEarned: r.rebateEarned,
      rebateCollected: r.rebateCollected,
      tierAchieved: null,
      source: "rebate",
      collectionDate: r.collectionDate ? r.collectionDate.toISOString() : null,
      notes: null,
    }))
    expect(sumDisplayedCollected(rows)).toBe(EXPECTED_COLLECTED)
  })

  it("surface: ContractPeriod rows do not affect collected total", () => {
    const mixed: PeriodRow[] = [
      ...FIXTURE.map<PeriodRow>((r) => ({
        id: r.id,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        totalSpend: 0,
        rebateEarned: r.rebateEarned,
        rebateCollected: r.rebateCollected,
        tierAchieved: null,
        source: "rebate",
        collectionDate: r.collectionDate
          ? r.collectionDate.toISOString()
          : null,
        notes: null,
      })),
      {
        id: "period-synth",
        periodStart: "2026-01-01",
        periodEnd: "2026-03-31",
        totalSpend: 123_456,
        rebateEarned: 888,
        rebateCollected: 9_999,
        tierAchieved: 2,
        source: "period",
        collectionDate: null,
        notes: null,
      },
    ]
    expect(sumDisplayedCollected(mixed)).toBe(EXPECTED_COLLECTED)
  })
})

describe("parity: Earned Lifetime across surfaces", () => {
  it("canonical helper: sumEarnedRebatesLifetime(FIXTURE, TODAY)", () => {
    expect(sumEarnedRebatesLifetime(FIXTURE, TODAY)).toBe(
      EXPECTED_EARNED_LIFETIME,
    )
  })

  it("surface: getContract(id).rebateEarned matches helper on same input", async () => {
    const { getContract } = await import("@/lib/actions/contracts/get-contract")
    contractRow = {
      id: FIXTURE_CONTRACT_ID,
      vendorId: "v-parity",
      facilityId: "fac-test",
      rebates: FIXTURE,
      periods: [],
      terms: [],
    }
    const result = (await getContract(FIXTURE_CONTRACT_ID)) as {
      rebateEarned: number
    }
    const runtimeToday = new Date()
    const expected = sumEarnedRebatesLifetime(
      FIXTURE as readonly EarnedRebateLike[],
      runtimeToday,
    )
    expect(result.rebateEarned).toBe(expected)
  })
})

describe("parity: fixture shape lint", () => {
  it("contains a null-payPeriodEnd row", () => {
    expect(FIXTURE.some((r) => r.payPeriodEnd === null)).toBe(true)
  })
  it("contains a future-dated payPeriodEnd row", () => {
    expect(
      FIXTURE.some(
        (r) => r.payPeriodEnd !== null && r.payPeriodEnd > TODAY,
      ),
    ).toBe(true)
  })
  it("contains a prior-year closed row", () => {
    expect(
      FIXTURE.some(
        (r) =>
          r.payPeriodEnd !== null &&
          r.payPeriodEnd.getUTCFullYear() < TODAY.getUTCFullYear(),
      ),
    ).toBe(true)
  })
  it("contains a collected-but-not-yet-earned row", () => {
    expect(
      FIXTURE.some(
        (r) =>
          r.collectionDate !== null &&
          r.payPeriodEnd !== null &&
          r.payPeriodEnd > TODAY,
      ),
    ).toBe(true)
  })
  it("contains an uncollected row", () => {
    expect(FIXTURE.some((r) => r.collectionDate === null)).toBe(true)
  })
})

export type _ReferencedTypes = CollectedRebateLike | EarnedRebateLike
