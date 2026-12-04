import { describe, it, expect, vi, beforeEach } from "vitest"

type ContractRow = {
  id: string
  vendorId: string
  facilityId: string | null
  name: string
  contractType: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  totalValue: number
}

type CogRow = {
  transactionDate: Date
  extendedPrice: number
  id?: string
  poNumber?: string | null
  vendorItemNo?: string | null
  inventoryDescription?: string | null
  contractId?: string | null
  matchStatus?: string
  vendorId?: string | null
  category?: string | null
}

type OpenPeriodStub = {
  termId: string
  periodStart: string
  periodEnd: string
  tierSpend: number
  currentTier: number
  currentPayable: number
}

type RebateRow = {
  payPeriodEnd: Date
  rebateEarned: number
  id?: string
  payPeriodStart?: Date
  rebateCollected?: number
  collectionDate?: Date | null
  notes?: string | null
}

type TierRow = {
  tierNumber: number
  tierName: string | null
  spendMin: number
  spendMax: number | null
  rebateValue: number
  rebateType?: string
}

type PricingRow = {
  vendorItemNo: string
  effectiveDate: Date | null
  expirationDate: Date | null
}

type POLineRow = {
  id: string
  vendorItemNo: string | null
  extendedPrice: number
  purchaseOrder: {
    poNumber: string
    orderDate: Date
    facilityId: string
    vendorId: string
  }
}

type ScheduleRow = {
  id: string
  facilityId: string
  reportType: string
  frequency: string
  dayOfWeek: number | null
  dayOfMonth: number | null
  emailRecipients: string[]
  isActive: boolean
  lastSentAt: Date | null
  createdAt: Date
  updatedAt: Date
}

let contractRows: ContractRow[] = []
let cogRows: CogRow[] = []
let rebateRows: RebateRow[] = []
let tierRows: TierRow[] = []
let pricingRows: PricingRow[] = []
let poLineRows: POLineRow[] = []
let scheduleRows: ScheduleRow[] = []

let contractById: ContractRow | null = null
let openPeriodStub: OpenPeriodStub | null = null
let contractVendorName = "Vendor Co"
let termScope: { appliesTo?: string; categories?: string[] } = {}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async () => {
        return contractRows.map((c) => ({
          status: c.status,
          expirationDate: c.expirationDate,
          totalValue: c.totalValue,
        }))
      }),
      findFirstOrThrow: vi.fn(async () => {
        if (!contractById) throw new Error("Contract not found")
        return {
          ...contractById,
          vendor: { id: contractById.vendorId, name: contractVendorName },
          terms: tierRows.length
            ? [
                {
                  id: "term-1",
                  effectiveStart: new Date("2026-01-01"),
                  tiers: tierRows,
                  ...termScope,
                },
              ]
            : [],
          pricingItems: pricingRows,
        }
      }),
    },
    cOGRecord: {
      findMany: vi.fn(async () => cogRows),
      findFirst: vi.fn(async () => null),
    },
    rebate: {
      findMany: vi.fn(async () => rebateRows),
    },
    pOLineItem: {
      findMany: vi.fn(async () => poLineRows),
    },
    reportSchedule: {
      findMany: vi.fn(async () =>
        scheduleRows.filter((s) => s.facilityId === "fac-test"),
      ),
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { id: string; facilityId: string }
        }) => {
          const row = scheduleRows.find(
            (s) => s.id === where.id && s.facilityId === where.facilityId,
          )
          return row ?? null
        },
      ),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Omit<ScheduleRow, "id" | "createdAt" | "updatedAt" | "dayOfWeek" | "lastSentAt"> & {
            dayOfWeek?: number | null
            dayOfMonth?: number | null
          }
        }) => {
          const row: ScheduleRow = {
            id: `sched-${scheduleRows.length + 1}`,
            facilityId: data.facilityId,
            reportType: data.reportType,
            frequency: data.frequency,
            dayOfWeek: data.dayOfWeek ?? null,
            dayOfMonth: data.dayOfMonth ?? null,
            emailRecipients: data.emailRecipients,
            isActive: data.isActive ?? true,
            lastSentAt: null,
            createdAt: new Date("2026-04-18T00:00:00Z"),
            updatedAt: new Date("2026-04-18T00:00:00Z"),
          }
          scheduleRows.push(row)
          return row
        },
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string }
          data: Partial<ScheduleRow>
        }) => {
          const row = scheduleRows.find((s) => s.id === where.id)
          if (!row) throw new Error("not found")
          Object.assign(row, data, { updatedAt: new Date() })
          return row
        },
      ),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        scheduleRows = scheduleRows.filter((s) => s.id !== where.id)
      }),
    },
  },
}))

vi.mock("@/lib/contracts/open-period-projection", () => ({
  loadContractOpenPeriodProjection: vi.fn(async () => ({
    projected: 0,
    headline: null,
    terms: [],
  })),
}))

vi.mock("@/lib/contracts/facility-feed-freshness", () => ({
  loadLatestFeedDate: vi.fn(async () => null),
}))

vi.mock("@/lib/contracts/open-period-tier-progress", () => ({
  openPeriodTierProgress: vi.fn(() => openPeriodStub),
  openPeriodLadderTerm: vi.fn(
    (terms: Array<{ id: string }>) => (openPeriodStub ? terms[0] ?? null : null),
  ),
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-test" },
    user: { id: "user-test" },
  })),
}))

import { getReportsOverview } from "@/lib/actions/reports/overview"
import { getRebateCalculationAudit } from "@/lib/actions/reports/audit-trail"
import {
  listReportSchedules,
  createReportSchedule,
  updateReportSchedule,
  deleteReportSchedule,
} from "@/lib/actions/reports/schedule"

beforeEach(() => {
  vi.clearAllMocks()
  termScope = {}
  contractRows = []
  cogRows = []
  rebateRows = []
  tierRows = []
  pricingRows = []
  poLineRows = []
  scheduleRows = []
  contractById = null
  openPeriodStub = null
  contractVendorName = "Vendor Co"
})

describe("getReportsOverview", () => {
  it("returns canonical payload shape (lifecycle + monthlyTrend + stats)", async () => {
    const result = await getReportsOverview()
    expect(result).toHaveProperty("lifecycle")
    expect(result).toHaveProperty("monthlyTrend")
    expect(result).toHaveProperty("stats")
    expect(result.stats).toMatchObject({
      totalContracts: 0,
      totalValue: 0,
      totalRebates: 0,
    })
  })

  it("empty contract list yields zero lifecycle buckets", async () => {
    const result = await getReportsOverview()
    expect(result.lifecycle).toEqual({
      active: 0,
      expiring: 0,
      expired: 0,
      other: 0,
    })
  })

  it("buckets lifecycle from contract statuses + expirationDate", async () => {
    const now = new Date("2026-04-18T00:00:00Z")
    contractRows = [
      {
        id: "c-active",
        vendorId: "v-1",
        facilityId: "fac-test",
        name: "Active",
        contractType: "usage",
        status: "active",
        effectiveDate: new Date("2025-01-01"),
        expirationDate: new Date("2028-01-01"),
        totalValue: 100_000,
      },
      {
        id: "c-expired",
        vendorId: "v-1",
        facilityId: "fac-test",
        name: "Expired",
        contractType: "usage",
        status: "expired",
        effectiveDate: new Date("2023-01-01"),
        expirationDate: new Date("2024-01-01"),
        totalValue: 50_000,
      },
    ]
    const result = await getReportsOverview({ dateTo: now })
    expect(result.lifecycle.active).toBe(1)
    expect(result.lifecycle.expired).toBe(1)
  })

  it("sums totalValue + totalRebates across the window", async () => {
    contractRows = [
      {
        id: "c-1",
        vendorId: "v-1",
        facilityId: "fac-test",
        name: "C1",
        contractType: "usage",
        status: "active",
        effectiveDate: new Date("2025-01-01"),
        expirationDate: new Date("2028-01-01"),
        totalValue: 100_000,
      },
      {
        id: "c-2",
        vendorId: "v-1",
        facilityId: "fac-test",
        name: "C2",
        contractType: "usage",
        status: "active",
        effectiveDate: new Date("2025-01-01"),
        expirationDate: new Date("2028-01-01"),
        totalValue: 250_000,
      },
    ]
    rebateRows = [
      { payPeriodEnd: new Date("2026-01-31"), rebateEarned: 1000 },
      { payPeriodEnd: new Date("2026-02-28"), rebateEarned: 2500 },
    ]
    const result = await getReportsOverview({
      dateFrom: new Date("2025-01-01"),
      dateTo: new Date("2026-12-31"),
    })
    expect(result.stats.totalContracts).toBe(2)
    expect(result.stats.totalValue).toBe(350_000)
    expect(result.stats.totalRebates).toBe(3500)
  })

  it("monthlyTrend returns 12 months with zero fill when no spend/rebates", async () => {
    const result = await getReportsOverview({
      dateTo: new Date("2026-04-18T00:00:00Z"),
    })
    expect(result.monthlyTrend).toHaveLength(12)
    for (const point of result.monthlyTrend) {
      expect(point.spend).toBe(0)
      expect(point.rebate).toBe(0)
    }
  })

  it("monthlyTrend aggregates spend by month", async () => {
    const ref = new Date("2026-04-18T00:00:00Z")
    cogRows = [
      { transactionDate: new Date("2026-04-10"), extendedPrice: 5000 },
      { transactionDate: new Date("2026-04-15"), extendedPrice: 2500 },
      { transactionDate: new Date("2026-03-01"), extendedPrice: 1000 },
    ]
    const result = await getReportsOverview({ dateTo: ref })
    const april = result.monthlyTrend.find((p) => p.month === "2026-04")
    const march = result.monthlyTrend.find((p) => p.month === "2026-03")
    expect(april?.spend).toBe(7500)
    expect(march?.spend).toBe(1000)
  })
})

describe("getRebateCalculationAudit", () => {
  const baseContract: ContractRow = {
    id: "c-1",
    vendorId: "v-1",
    facilityId: "fac-test",
    name: "Arthrex Usage",
    contractType: "usage",
    status: "active",
    effectiveDate: new Date("2026-01-01"),
    expirationDate: new Date("2028-12-31"),
    totalValue: 1_000_000,
  }

  const twoTiers: TierRow[] = [
    {
      tierNumber: 1,
      tierName: "Tier 1",
      spendMin: 0,
      spendMax: 500_000,
      rebateValue: 0.02,
      rebateType: "percent_of_spend",
    },
    {
      tierNumber: 2,
      tierName: "Tier 2",
      spendMin: 500_000,
      spendMax: null,
      rebateValue: 0.04,
      rebateType: "percent_of_spend",
    },
  ]

  const openPeriod = (over: Partial<OpenPeriodStub>): OpenPeriodStub => ({
    termId: "term-1",
    periodStart: "2026-01-01T00:00:00.000Z",
    periodEnd: "2026-12-31T00:00:00.000Z",
    tierSpend: 0,
    currentTier: 1,
    currentPayable: 0,
    ...over,
  })

  it("assembles the audit payload with contract + tier info", async () => {
    contractById = baseContract
    tierRows = twoTiers
    openPeriodStub = openPeriod({})
    const result = await getRebateCalculationAudit("c-1")
    expect(result.contract.id).toBe("c-1")
    expect(result.contract.vendor).toBe("Vendor Co")
    expect(result.tiers).toHaveLength(2)
    expect(result.tiers[0].maxSpend).toBe(500_000)
    expect(result.currentTier).toBe("Tier 1")
  })

  it("reads a shared contract's lines and its vendors' lines at every participating facility", async () => {
    const { prisma } = await import("@/lib/db")
    const cogMock = vi.mocked(prisma.cOGRecord.findMany)
    cogMock.mockClear()
    contractById = {
      ...baseContract,
      contractFacilities: [{ facilityId: "fac-test" }, { facilityId: "fac-sibling" }],
    } as ContractRow
    tierRows = twoTiers
    openPeriodStub = openPeriod({})
    await getRebateCalculationAudit("c-1")
    const where = (cogMock.mock.calls.at(-1)?.[0] as { where: Record<string, unknown> }).where
    expect((where.facilityId as { in: string[] }).in.sort()).toEqual(["fac-sibling", "fac-test"])
    expect(where.OR).toEqual([{ contractId: "c-1" }, { vendorId: { in: ["v-1"] } }])
  })

  it("includes the contract's lines and its vendors' unmatched lines, never another contract's", async () => {
    contractById = baseContract
    tierRows = [{ ...twoTiers[0], spendMax: null, rebateValue: 0.05 }]
    openPeriodStub = openPeriod({ tierSpend: 150_000, currentPayable: 7_500 })
    cogRows = [
      {
        id: "cog-1",
        poNumber: "PO-1",
        vendorItemNo: "SKU-ON",
        transactionDate: new Date("2026-06-01"),
        extendedPrice: 100_000,
        contractId: "c-1",
        matchStatus: "on_contract",
        vendorId: "v-1",
        category: "Arthroscopy",
      },
      {
        id: "cog-2",
        poNumber: "PO-2",
        vendorItemNo: "SKU-OFF",
        transactionDate: new Date("2026-06-02"),
        extendedPrice: 50_000,
        contractId: null,
        matchStatus: "off_contract_item",
        vendorId: "v-1",
        category: "Arthroscopy",
      },
      {
        id: "cog-3",
        poNumber: "PO-3",
        vendorItemNo: "SKU-OTHER",
        transactionDate: new Date("2026-06-03"),
        extendedPrice: 25_000,
        contractId: "c-other",
        matchStatus: "on_contract",
        vendorId: "v-1",
        category: "Arthroscopy",
      },
      {
        id: "cog-4",
        poNumber: "PO-4",
        vendorItemNo: "SKU-ELSEWHERE",
        transactionDate: new Date("2026-06-04"),
        extendedPrice: 9_000,
        contractId: null,
        matchStatus: "off_contract_item",
        vendorId: "v-other",
        category: "Arthroscopy",
      },
    ]
    const result = await getRebateCalculationAudit("c-1")
    expect(result.inclusions.map((p) => p.poNumber).sort()).toEqual(["PO-1", "PO-2"])
    expect(result.excludedPOs.map((p) => p.poNumber).sort()).toEqual(["PO-3", "PO-4"])
    expect(result.calc.totalEligibleSpend).toBe(150_000)
    expect(result.calc.grossRebate).toBe(7_500)
    expect(result.lineCounts).toEqual({ included: 2, excluded: 2 })
  })

  it("includes a vendor's unmatched line only in a category-scoped term's categories", async () => {
    contractById = baseContract
    termScope = { appliesTo: "specific_category", categories: ["Arthroscopy"] }
    tierRows = [{ ...twoTiers[0], spendMax: null, rebateValue: 0.05 }]
    openPeriodStub = openPeriod({ tierSpend: 50_000, currentPayable: 2_500 })
    cogRows = [
      {
        id: "cog-1",
        poNumber: "PO-IN",
        transactionDate: new Date("2026-06-01"),
        extendedPrice: 50_000,
        contractId: null,
        matchStatus: "off_contract_item",
        vendorId: "v-1",
        category: "Arthroscopy",
      },
      {
        id: "cog-2",
        poNumber: "PO-OUT",
        transactionDate: new Date("2026-06-02"),
        extendedPrice: 70_000,
        contractId: null,
        matchStatus: "off_contract_item",
        vendorId: "v-1",
        category: "Spine",
      },
    ]
    const result = await getRebateCalculationAudit("c-1")
    expect(result.inclusions.map((p) => p.poNumber)).toEqual(["PO-IN"])
    expect(result.excludedPOs.map((p) => p.poNumber)).toEqual(["PO-OUT"])
    expect(result.calc.totalEligibleSpend).toBe(50_000)
  })

  it("returns empty tiers + zero rebate when contract has no terms", async () => {
    contractById = baseContract
    tierRows = []
    const result = await getRebateCalculationAudit("c-1")
    expect(result.tiers).toEqual([])
    expect(result.calc.totalEligibleSpend).toBe(0)
    expect(result.calc.grossRebate).toBe(0)
    expect(result.calc.netRebate).toBe(0)
    expect(result.window).toBeNull()
  })

  it("takes the current tier from the open-period projection, not a separate lookup", async () => {
    contractById = baseContract
    tierRows = twoTiers
    openPeriodStub = openPeriod({ tierSpend: 600_000, currentTier: 2, currentPayable: 24_000 })
    const result = await getRebateCalculationAudit("c-1")
    expect(result.currentTier).toBe("Tier 2")
    expect(result.calc.currentTierRate).toBe(4)
    expect(result.calc.grossRebate).toBe(24_000)
  })

  it("reports the Rebate ledger through the canonical reducers", async () => {
    contractById = baseContract
    tierRows = twoTiers
    openPeriodStub = openPeriod({})
    rebateRows = [
      {
        id: "r-1",
        payPeriodStart: new Date("2026-01-01"),
        payPeriodEnd: new Date("2026-03-31"),
        rebateEarned: 1_000,
        rebateCollected: 400,
        collectionDate: new Date("2026-04-15"),
        notes: "[auto-carve-out-accrual] term:t1",
      },
      {
        id: "r-2",
        payPeriodStart: new Date("2099-01-01"),
        payPeriodEnd: new Date("2099-03-31"),
        rebateEarned: 5_000,
        rebateCollected: 0,
        collectionDate: null,
        notes: "[auto-accrual]",
      },
    ]
    const result = await getRebateCalculationAudit("c-1")
    expect(result.ledger.earnedToDate).toBe(1_000)
    expect(result.ledger.collectedToDate).toBe(400)
    expect(result.ledger.outstanding).toBe(600)
    expect(result.ledger.rows.find((r) => r.id === "r-1")?.source).toBe("Carve Out")
    expect(result.ledger.rows.find((r) => r.id === "r-2")?.closed).toBe(false)
  })
})

describe("ReportSchedule CRUD", () => {
  it("listReportSchedules returns only rows for the active facility", async () => {
    scheduleRows = [
      {
        id: "s-1",
        facilityId: "fac-test",
        reportType: "contract_performance",
        frequency: "monthly",
        dayOfWeek: null,
        dayOfMonth: 1,
        emailRecipients: ["a@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-01"),
        updatedAt: new Date("2026-04-01"),
      },
      {
        id: "s-2",
        facilityId: "fac-other",
        reportType: "spend_analysis",
        frequency: "weekly",
        dayOfWeek: 1,
        dayOfMonth: null,
        emailRecipients: ["b@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-02"),
        updatedAt: new Date("2026-04-02"),
      },
    ]
    const result = await listReportSchedules()
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe("s-1")
    expect(result[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it("createReportSchedule maps spec reportType → DB enum (usage → contract_performance)", async () => {
    const created = await createReportSchedule({
      name: "Monthly Usage",
      reportType: "usage",
      frequency: "monthly",
      recipients: ["ops@x.com"],
    })
    expect(created.reportType).toBe("contract_performance")
    expect(created.frequency).toBe("monthly")
    expect(created.emailRecipients).toEqual(["ops@x.com"])
    expect(created.facilityId).toBe("fac-test")
  })

  it("createReportSchedule maps discrepancy → spend_analysis", async () => {
    const created = await createReportSchedule({
      name: "Price Discrepancy",
      reportType: "discrepancy",
      frequency: "weekly",
      recipients: ["ops@x.com"],
    })
    expect(created.reportType).toBe("spend_analysis")
    expect(created.frequency).toBe("weekly")
  })

  it("createReportSchedule maps quarterly → monthly with dayOfMonth=1", async () => {
    const created = await createReportSchedule({
      name: "Quarterly Usage",
      reportType: "usage",
      frequency: "quarterly",
      recipients: ["ops@x.com"],
    })
    expect(created.frequency).toBe("monthly")
    expect(created.dayOfMonth).toBe(1)
  })

  it("createReportSchedule rejects empty recipients", async () => {
    await expect(
      createReportSchedule({
        name: "Bad",
        reportType: "usage",
        frequency: "monthly",
        recipients: [],
      }),
    ).rejects.toThrow()
  })

  it("createReportSchedule rejects invalid email format", async () => {
    await expect(
      createReportSchedule({
        name: "Bad",
        reportType: "usage",
        frequency: "monthly",
        recipients: ["not-an-email"],
      }),
    ).rejects.toThrow()
  })

  it("updateReportSchedule refuses rows outside the facility", async () => {
    scheduleRows = [
      {
        id: "s-other",
        facilityId: "fac-other",
        reportType: "contract_performance",
        frequency: "monthly",
        dayOfWeek: null,
        dayOfMonth: 1,
        emailRecipients: ["a@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-01"),
        updatedAt: new Date("2026-04-01"),
      },
    ]
    await expect(
      updateReportSchedule("s-other", { frequency: "weekly" }),
    ).rejects.toThrow(/not found/)
  })

  it("updateReportSchedule applies frequency mapping", async () => {
    scheduleRows = [
      {
        id: "s-1",
        facilityId: "fac-test",
        reportType: "contract_performance",
        frequency: "monthly",
        dayOfWeek: null,
        dayOfMonth: null,
        emailRecipients: ["a@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-01"),
        updatedAt: new Date("2026-04-01"),
      },
    ]
    const updated = await updateReportSchedule("s-1", {
      frequency: "quarterly",
      recipients: ["b@x.com"],
    })
    expect(updated.frequency).toBe("monthly")
    expect(updated.dayOfMonth).toBe(1)
    expect(updated.emailRecipients).toEqual(["b@x.com"])
  })

  it("deleteReportSchedule removes the row when owned", async () => {
    scheduleRows = [
      {
        id: "s-1",
        facilityId: "fac-test",
        reportType: "contract_performance",
        frequency: "monthly",
        dayOfWeek: null,
        dayOfMonth: null,
        emailRecipients: ["a@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-01"),
        updatedAt: new Date("2026-04-01"),
      },
    ]
    await deleteReportSchedule("s-1")
    expect(scheduleRows).toHaveLength(0)
  })

  it("deleteReportSchedule refuses rows outside the facility", async () => {
    scheduleRows = [
      {
        id: "s-other",
        facilityId: "fac-other",
        reportType: "contract_performance",
        frequency: "monthly",
        dayOfWeek: null,
        dayOfMonth: null,
        emailRecipients: ["a@x.com"],
        isActive: true,
        lastSentAt: null,
        createdAt: new Date("2026-04-01"),
        updatedAt: new Date("2026-04-01"),
      },
    ]
    await expect(deleteReportSchedule("s-other")).rejects.toThrow(
      /not found/,
    )
    expect(scheduleRows).toHaveLength(1)
  })
})
