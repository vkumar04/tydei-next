import { describe, it, expect, vi } from "vitest"

type Row = Record<string, unknown>

function matches(row: Row, where: unknown): boolean {
  if (where === null || typeof where !== "object") return true
  return Object.entries(where as Row).every(([key, cond]) => {
    if (key === "AND") return (cond as unknown[]).every((w) => matches(row, w))
    if (key === "OR") return (cond as unknown[]).some((w) => matches(row, w))
    if (key === "NOT") return !matches(row, cond)
    const value = row[key]
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
      const op = cond as Row
      if ("in" in op) return (op.in as unknown[]).includes(value)
      if ("not" in op) return value !== op.not
      return true
    }
    return value === cond
  })
}

const PRINCIPAL = 100_000
const PAYMENTS = 20_000
const CAPACITY = PRINCIPAL - PAYMENTS

const capital = {
  id: "cap-1",
  name: "Robot Capital",
  contractType: "capital",
  facilityId: "fac-1",
  vendorId: "v-1",
  tieInCapitalContractId: null,
  effectiveDate: new Date("2025-01-01T00:00:00Z"),
  amortizationShape: "symmetrical",
  performancePeriod: null,
  rebatePayPeriod: null,
  amortizationRows: [] as Row[],
  totalValue: PRINCIPAL,
  contractFacilities: [] as Row[],
  additionalVendorIds: [] as string[],
  terms: [] as Row[],
  capitalLineItems: [
    {
      id: "li-1",
      contractId: "cap-1",
      description: "Robot",
      itemNumber: null,
      serialNumber: null,
      contractTotal: PRINCIPAL,
      initialSales: 0,
      interestRate: 0,
      termMonths: 60,
      paymentType: "fixed",
      paymentCadence: "quarterly",
    },
  ],
  payments: [{ paymentAmount: PAYMENTS }],
  creditEntries: [] as Row[],
  get rebates() {
    return REBATES.filter((r) => r.contractId === "cap-1").map((r) => ({
      id: r.id,
      collectionDate: r.collectionDate,
      rebateCollected: r.rebateCollected,
    }))
  },
}

const linkedUsage = {
  id: "usage-1",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-1",
  tieInCapitalContractId: "cap-1",
}

const plainUsage = {
  id: "usage-2",
  contractType: "usage",
  facilityId: "fac-1",
  vendorId: "v-2",
  tieInCapitalContractId: null,
}

const CONTRACTS: Row[] = [capital, linkedUsage, plainUsage]

const rebate = (
  id: string,
  contractId: string,
  amount: number,
  payPeriodEnd: string,
  collectionDate: string,
) => ({
  id,
  contractId,
  facilityId: "fac-1",
  rebateEarned: amount,
  rebateCollected: amount,
  payPeriodEnd: new Date(payPeriodEnd),
  collectionDate: new Date(collectionDate),
})

const REBATES = [
  rebate("r-1", "cap-1", 30_000, "2025-03-31T00:00:00Z", "2025-04-15T00:00:00Z"),
  rebate("r-2", "usage-1", 40_000, "2025-06-30T00:00:00Z", "2025-07-15T00:00:00Z"),
  rebate("r-3", "usage-1", 25_000, "2025-09-30T00:00:00Z", "2025-10-15T00:00:00Z"),
  rebate("r-4", "usage-2", 7_000, "2025-09-30T00:00:00Z", "2025-10-15T00:00:00Z"),
]

const COLLECTED_IN_GROUP = 30_000 + 40_000 + 25_000
const OVERFLOW = COLLECTED_IN_GROUP - CAPACITY

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async ({ where }: { where: unknown }) =>
        CONTRACTS.find((c) => matches(c, where)) ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: unknown }) =>
        CONTRACTS.filter((c) => matches(c, where)),
      ),
    },
    rebate: {
      findMany: vi.fn(async ({ where }: { where: { contract?: unknown } & Row }) => {
        const { contract: contractWhere, ...rest } = where
        return REBATES.filter((r) => {
          const contract = CONTRACTS.find((c) => c.id === r.contractId)
          return contract !== undefined && matches(contract, contractWhere) && matches(r, rest)
        }).map((r) => {
          const c = CONTRACTS.find((x) => x.id === r.contractId)!
          return {
            ...r,
            contract: {
              id: c.id,
              contractType: c.contractType,
              tieInCapitalContractId: c.tieInCapitalContractId,
              vendorId: c.vendorId,
              facilityId: c.facilityId,
            },
          }
        })
      }),
    },
    cOGRecord: {
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      groupBy: vi.fn(async () => []),
    },
    contractPeriod: {
      aggregate: vi.fn(async () => ({ _sum: { totalSpend: 0 } })),
      groupBy: vi.fn(async () => []),
    },
    contractPricing: {
      aggregate: vi.fn(async () => ({ _avg: { carveOutPercent: null } })),
    },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
}))

vi.mock("@/lib/actions/contracts-auth", () => ({
  contractOwnershipWhere: vi.fn((id: string) => ({ id })),
  contractsOwnedByFacility: vi.fn(() => ({})),
  facilityScopeClause: vi.fn(() => ({})),
}))

vi.mock("@/lib/serialize", () => ({ serialize: <T,>(x: T): T => x }))

import { getContractCapitalSchedule } from "@/lib/actions/contracts/tie-in"
import { loadFacilityDashboardRebateRows } from "@/lib/dashboard/kpi-summary"
import { buildDashboardRebateSplit } from "@/lib/dashboard/rebate-agg"
import { buildReportOverview } from "@/lib/reports/overview-core"
import {
  capitalSharesForGroup,
  type CapitalLedgerRow,
} from "@/lib/contracts/rebate-capital-filter"

const TODAY = new Date("2026-12-04T12:00:00Z")

describe("capital overflow: one tie-in group whose rebates exceed principal less payments", () => {
  it("splits capital and cash the same on the contract header, the dashboard and the reports overview", async () => {
    const header = (await getContractCapitalSchedule("cap-1")).rebateCapitalSplit
    const rows = await loadFacilityDashboardRebateRows("fac-1")
    const dashboard = buildDashboardRebateSplit(rows, TODAY)
    const groupRows = rows.filter((r) => r.contractId !== "usage-2")
    const dashboardGroup = buildDashboardRebateSplit(groupRows, TODAY)
    const reports = buildReportOverview({
      contractRows: [],
      cogRows: [],
      rebateRows: groupRows,
      referenceDate: TODAY,
    }).stats.rebateSplit

    expect(header.capitalPaydown).toBeCloseTo(CAPACITY, 6)
    expect(header.cash).toBeCloseTo(OVERFLOW, 6)
    expect(header.total).toBeCloseTo(COLLECTED_IN_GROUP, 6)

    expect(dashboardGroup.collectedLifetime.capitalPaydown).toBeCloseTo(header.capitalPaydown, 6)
    expect(dashboardGroup.collectedLifetime.cash).toBeCloseTo(header.cash, 6)
    expect(dashboardGroup.earnedLifetime.capitalPaydown).toBeCloseTo(CAPACITY, 6)
    expect(dashboardGroup.earnedLifetime.cash).toBeCloseTo(OVERFLOW, 6)

    expect(reports.capitalPaydown).toBeCloseTo(dashboardGroup.earnedLifetime.capitalPaydown, 6)
    expect(reports.cash).toBeCloseTo(dashboardGroup.earnedLifetime.cash, 6)
    expect(reports.total).toBeCloseTo(COLLECTED_IN_GROUP, 6)

    expect(dashboard.collectedLifetime.capitalPaydown).toBeCloseTo(CAPACITY, 6)
    expect(dashboard.collectedLifetime.cash).toBeCloseTo(OVERFLOW + 7_000, 6)
  })

  it("applies capital up to the remaining balance and leaves nothing owed", async () => {
    const schedule = await getContractCapitalSchedule("cap-1")
    expect(schedule.rebateAppliedToCapital).toBeCloseTo(CAPACITY, 6)
    expect(schedule.paymentsAppliedToCapital).toBe(PAYMENTS)
    expect(schedule.remainingBalance).toBeCloseTo(0, 6)
  })
})

describe("capitalSharesForGroup", () => {
  const row = (
    id: string,
    amount: number,
    payPeriodEnd: string | null,
    collectionDate: string | null = payPeriodEnd,
  ): CapitalLedgerRow => ({
    id,
    rebateEarned: amount,
    rebateCollected: collectionDate === null ? 0 : amount,
    payPeriodEnd: payPeriodEnd === null ? null : new Date(payPeriodEnd),
    collectionDate: collectionDate === null ? null : new Date(collectionDate),
  })

  it("fills capacity in date order, not input order, and ties break by id", () => {
    const shares = capitalSharesForGroup(
      [row("b", 60, "2026-06-30"), row("a", 60, "2026-03-31"), row("c", 10, "2026-06-30")],
      100,
    )
    expect(shares.get("a")).toEqual({ earned: 1, collected: 1 })
    expect(shares.get("b")!.earned).toBeCloseTo(40 / 60, 9)
    expect(shares.get("c")).toEqual({ earned: 0, collected: 0 })
  })

  it("splits the row that crosses the balance pro rata and gives later rows nothing", () => {
    const shares = capitalSharesForGroup(
      [row("r1", 50, "2026-01-31"), row("r2", 100, "2026-02-28"), row("r3", 20, "2026-03-31")],
      80,
    )
    expect(shares.get("r1")!.earned).toBe(1)
    expect(shares.get("r2")!.earned).toBeCloseTo(0.3, 9)
    expect(shares.get("r3")!.earned).toBe(0)
  })

  it("keeps a negative true-up row whole and gives its amount back to the balance", () => {
    const shares = capitalSharesForGroup(
      [row("a", 80, "2026-01-31"), row("n", -30, "2026-02-28"), row("b", 60, "2026-03-31")],
      100,
    )
    expect(shares.get("a")!.earned).toBe(1)
    expect(shares.get("n")!.earned).toBe(1)
    expect(shares.get("b")!.earned).toBeCloseTo(50 / 60, 9)
  })

  it("applies every row in full when the capacity is unbounded", () => {
    const shares = capitalSharesForGroup(
      [row("a", 1_000_000, "2026-01-31"), row("b", 5, null)],
      Infinity,
    )
    expect(shares.get("a")).toEqual({ earned: 1, collected: 1 })
    expect(shares.get("b")).toEqual({ earned: 1, collected: 1 })
  })

  it("gives nothing to capital once the balance is paid off", () => {
    const shares = capitalSharesForGroup([row("a", 10, "2026-01-31")], 0)
    expect(shares.get("a")).toEqual({ earned: 0, collected: 0 })
  })

  it("allocates collections by collection date and leaves uncollected rows at full share", () => {
    const shares = capitalSharesForGroup(
      [
        row("early-earned-late-paid", 70, "2026-01-31", "2026-09-30"),
        row("late-earned-early-paid", 70, "2026-03-31", "2026-04-15"),
        row("unpaid", 40, "2026-05-31", null),
      ],
      100,
    )
    expect(shares.get("early-earned-late-paid")!.earned).toBe(1)
    expect(shares.get("late-earned-early-paid")!.earned).toBeCloseTo(30 / 70, 9)
    expect(shares.get("unpaid")!.earned).toBe(0)
    expect(shares.get("late-earned-early-paid")!.collected).toBe(1)
    expect(shares.get("early-earned-late-paid")!.collected).toBeCloseTo(30 / 70, 9)
    expect(shares.get("unpaid")!.collected).toBe(1)
  })
})
