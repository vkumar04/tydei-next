import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  setNoOpenPeriod,
  setOpenPeriodFailure,
  setOpenPeriodSpend,
} from "@/tests/support/open-period-projection-fake"
import {
  loadContractOpenPeriodProjection,
  openPeriodStepForTerm,
  openPeriodTermState,
} from "@/lib/contracts/open-period-projection"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"

vi.mock("@/lib/contracts/open-period-projection", async () =>
  (await import("@/tests/support/open-period-projection-fake")).fakeOpenPeriodProjectionModule(),
)

type AlertRow = {
  id: string
  facilityId: string
  portalType: string
  alertType: string
  title: string
  description: string | null
  severity: "low" | "medium" | "high"
  status: "new_alert" | "read" | "resolved" | "dismissed"
  contractId: string | null
  vendorId: string | null
  metadata: Record<string, unknown>
  actionLink: string | null
  createdAt: Date
  readAt: Date | null
  resolvedAt: Date | null
  dismissedAt: Date | null
}

let alertRows: AlertRow[] = []
let cogRows: Array<Record<string, unknown>> = []
let contractRows: Array<Record<string, unknown>> = []
let rebateRows: Array<Record<string, unknown>> = []
let termSpend = 0
let renewalAlertSettingsRows: Array<{
  expirationAlertDays: number
  renewalReminderDaysBefore: number[]
}> = []

const createdAlerts: Array<Record<string, unknown>> = []
const updatedAlerts: Array<{ id: string; data: Record<string, unknown> }> = []

vi.mock("@/lib/db", () => ({
  prisma: {
    invoice: {
      findMany: vi.fn(async () => []),
    },
    alert: {
      findMany: vi.fn(
        async ({ where }: { where?: Record<string, unknown> } = {}) => {
          const w = (where ?? {}) as {
            facilityId?: string
            status?:
              | AlertRow["status"]
              | { in?: AlertRow["status"][] }
            portalType?: string
            id?: { in?: string[] }
          }
          return alertRows
            .filter((r) =>
              w.facilityId === undefined ? true : r.facilityId === w.facilityId,
            )
            .filter((r) =>
              w.portalType === undefined ? true : r.portalType === w.portalType,
            )
            .filter((r) => {
              if (w.status === undefined) return true
              if (typeof w.status === "string") return r.status === w.status
              const list = w.status.in
              return list ? list.includes(r.status) : true
            })
            .filter((r) => {
              if (w.id === undefined) return true
              return w.id.in ? w.id.in.includes(r.id) : true
            })
        },
      ),
      create: vi.fn(
        async ({ data }: { data: Record<string, unknown> }) => {
          createdAlerts.push(data)
          const row: AlertRow = {
            id: `new-${createdAlerts.length}`,
            facilityId: (data.facilityId as string) ?? "",
            portalType: (data.portalType as string) ?? "facility",
            alertType: (data.alertType as string) ?? "other",
            title: (data.title as string) ?? "",
            description: (data.description as string) ?? null,
            severity:
              (data.severity as AlertRow["severity"]) ?? "medium",
            status: "new_alert",
            contractId: (data.contractId as string | null) ?? null,
            vendorId: (data.vendorId as string | null) ?? null,
            metadata: (data.metadata as Record<string, unknown>) ?? {},
            actionLink: (data.actionLink as string | null) ?? null,
            createdAt: new Date(),
            readAt: null,
            resolvedAt: null,
            dismissedAt: null,
          }
          alertRows.push(row)
          return row
        },
      ),
      createMany: vi.fn(
        async ({ data }: { data: Array<Record<string, unknown>> }) => {
          for (const d of data) {
            createdAlerts.push(d)
            alertRows.push({
              id: `new-${createdAlerts.length}`,
              facilityId: (d.facilityId as string) ?? "",
              portalType: (d.portalType as string) ?? "facility",
              alertType: (d.alertType as string) ?? "other",
              title: (d.title as string) ?? "",
              description: (d.description as string) ?? null,
              severity: (d.severity as AlertRow["severity"]) ?? "medium",
              status: "new_alert",
              contractId: (d.contractId as string | null) ?? null,
              vendorId: (d.vendorId as string | null) ?? null,
              metadata: (d.metadata as Record<string, unknown>) ?? {},
              actionLink: (d.actionLink as string | null) ?? null,
              createdAt: new Date(),
              readAt: null,
              resolvedAt: null,
              dismissedAt: null,
            })
          }
          return { count: data.length }
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            id: string | { in: string[] }
            facilityId?: string
            status?: { in: AlertRow["status"][] }
          }
          data: Record<string, unknown>
        }) => {
          let count = 0
          const ids = typeof where.id === "string" ? [where.id] : where.id.in
          for (const row of alertRows) {
            if (where.facilityId !== undefined && row.facilityId !== where.facilityId) continue
            if (where.status && !where.status.in.includes(row.status)) continue
            if (ids.includes(row.id)) {
              updatedAlerts.push({ id: row.id, data })
              Object.assign(row, data)
              count++
            }
          }
          return { count }
        },
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; facilityId?: string }
          data: Record<string, unknown>
        }) => {
          const row = alertRows.find(
            (r) =>
              r.id === where.id &&
              (where.facilityId === undefined ||
                r.facilityId === where.facilityId),
          )
          if (!row) throw new Error(`alert ${where.id} not found`)
          updatedAlerts.push({ id: where.id, data })
          Object.assign(row, data)
          return row
        },
      ),
    },
    cOGRecord: {
      findMany: vi.fn(async () => cogRows),
      aggregate: vi.fn(async () => ({
        _sum: { extendedPrice: termSpend },
      })),
    },
    contract: {
      findMany: vi.fn(async () => contractRows),
    },
    rebate: {
      findMany: vi.fn(async () => rebateRows),
    },
    tieInBundle: {
      findMany: vi.fn(async () => []),
    },
    renewalAlertSettings: {
      findMany: vi.fn(async () => renewalAlertSettingsRows),
    },
    $transaction: vi.fn(
      async (ops: Promise<unknown>[]) => Promise.all(ops),
    ),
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

import {
  bulkUpdateAlerts,
  markAllAlertsRead,
  getRankedAlerts,
  synthesizeAndPersistAlerts,
} from "@/lib/actions/alerts"

function mkAlert(overrides: Partial<AlertRow> = {}): AlertRow {
  return {
    id: "a-1",
    facilityId: "fac-1",
    portalType: "facility",
    alertType: "off_contract",
    title: "Sample",
    description: null,
    severity: "medium",
    status: "new_alert",
    contractId: null,
    vendorId: null,
    metadata: {},
    actionLink: null,
    createdAt: new Date("2026-04-10T00:00:00Z"),
    readAt: null,
    resolvedAt: null,
    dismissedAt: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setOpenPeriodSpend(() => 0)
  alertRows = []
  cogRows = []
  contractRows = []
  rebateRows = []
  renewalAlertSettingsRows = []
  createdAlerts.length = 0
  updatedAlerts.length = 0
})

describe("bulkUpdateAlerts", () => {
  it("all-transitionable → all updated", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-2", status: "new_alert" }),
      mkAlert({ id: "a-3", status: "read" }),
    ]
    const result = await bulkUpdateAlerts({
      alertIds: ["a-1", "a-2", "a-3"],
      action: "resolve",
    })
    expect(result.updated).toBe(3)
    expect(result.skipped).toBe(0)
    const statuses = alertRows.map((r) => r.status).sort()
    expect(statuses).toEqual(["resolved", "resolved", "resolved"])
    expect(alertRows.every((r) => r.resolvedAt !== null)).toBe(true)
  })

  it("mixed → some skipped (dismissed can't go back)", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-2", status: "dismissed" }),
      mkAlert({ id: "a-3", status: "read" }),
    ]
    const result = await bulkUpdateAlerts({
      alertIds: ["a-1", "a-2", "a-3"],
      action: "resolve",
    })
    expect(result.updated).toBe(2)
    expect(result.skipped).toBe(1)
    expect(alertRows.find((r) => r.id === "a-2")?.status).toBe("dismissed")
  })

  it("skips mark_read on already-read rows", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-2", status: "read" }),
    ]
    const result = await bulkUpdateAlerts({
      alertIds: ["a-1", "a-2"],
      action: "mark_read",
    })
    expect(result.updated).toBe(1)
    expect(result.skipped).toBe(1)
    expect(alertRows.find((r) => r.id === "a-1")?.status).toBe("read")
    expect(alertRows.find((r) => r.id === "a-1")?.readAt).not.toBeNull()
  })

  it("does not touch alerts belonging to another facility", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-foreign", facilityId: "fac-2", status: "new_alert" }),
    ]
    const result = await bulkUpdateAlerts({
      alertIds: ["a-1", "a-foreign"],
      action: "dismiss",
    })
    expect(result.updated).toBe(1)
    expect(result.skipped).toBe(1)
    expect(alertRows.find((r) => r.id === "a-foreign")?.status).toBe(
      "new_alert",
    )
    expect(alertRows.find((r) => r.id === "a-foreign")?.dismissedAt).toBeNull()
  })

  it("returns zeroes on empty input", async () => {
    const result = await bulkUpdateAlerts({
      alertIds: [],
      action: "resolve",
    })
    expect(result).toEqual({ updated: 0, skipped: 0 })
  })

  it("writes an audit log entry", async () => {
    alertRows = [mkAlert({ id: "a-1", status: "new_alert" })]
    await bulkUpdateAlerts({ alertIds: ["a-1"], action: "dismiss" })
    expect(logAuditMock).toHaveBeenCalled()
    const call = logAuditMock.mock.calls[0][0]
    expect(call.action).toBe("alerts.bulk_dismiss")
    expect(call.entityType).toBe("alert")
  })
})

describe("markAllAlertsRead", () => {
  it("only updates new_alert rows", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-2", status: "new_alert" }),
      mkAlert({ id: "a-3", status: "read" }),
      mkAlert({ id: "a-4", status: "resolved" }),
      mkAlert({ id: "a-5", status: "dismissed" }),
    ]
    const result = await markAllAlertsRead()
    expect(result.updated).toBe(2)
    expect(alertRows.find((r) => r.id === "a-1")?.status).toBe("read")
    expect(alertRows.find((r) => r.id === "a-2")?.status).toBe("read")
    expect(alertRows.find((r) => r.id === "a-1")?.readAt).not.toBeNull()
    expect(alertRows.find((r) => r.id === "a-3")?.status).toBe("read")
    expect(alertRows.find((r) => r.id === "a-4")?.status).toBe("resolved")
    expect(alertRows.find((r) => r.id === "a-5")?.status).toBe("dismissed")
  })

  it("does not touch another facility's new_alert rows", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-foreign", facilityId: "fac-2", status: "new_alert" }),
    ]
    const result = await markAllAlertsRead()
    expect(result.updated).toBe(1)
    expect(alertRows.find((r) => r.id === "a-foreign")?.status).toBe(
      "new_alert",
    )
  })

  it("is a no-op when nothing unread", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "read" }),
      mkAlert({ id: "a-2", status: "resolved" }),
    ]
    const result = await markAllAlertsRead()
    expect(result.updated).toBe(0)
  })
})

describe("getRankedAlerts", () => {
  it("sorts high severity + big dollar impact above low severity", async () => {
    const now = new Date("2026-04-18T00:00:00Z")
    alertRows = [
      mkAlert({
        id: "a-low",
        severity: "low",
        alertType: "tier_threshold",
        metadata: { amount_needed: 100 },
        createdAt: now,
      }),
      mkAlert({
        id: "a-high",
        severity: "high",
        alertType: "off_contract",
        metadata: { total_amount: 200_000 },
        createdAt: now,
      }),
      mkAlert({
        id: "a-med",
        severity: "medium",
        alertType: "rebate_due",
        metadata: { amount: 10_000 },
        createdAt: now,
      }),
    ]
    const ranked = await getRankedAlerts({ limit: 10 })
    expect(ranked.map((r) => r.id)).toEqual(["a-high", "a-med", "a-low"])
    expect(ranked[0].dollarImpact).toBe(200_000)
    expect(ranked[1].dollarImpact).toBe(10_000)
  })

  it("applies age decay — newer alerts beat older ones at equal severity", async () => {
    const now = new Date()
    const old = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000)
    alertRows = [
      mkAlert({
        id: "a-old",
        severity: "medium",
        alertType: "rebate_due",
        metadata: { amount: 1_000 },
        createdAt: old,
      }),
      mkAlert({
        id: "a-new",
        severity: "medium",
        alertType: "rebate_due",
        metadata: { amount: 1_000 },
        createdAt: now,
      }),
    ]
    const ranked = await getRankedAlerts({ limit: 10 })
    expect(ranked[0].id).toBe("a-new")
    expect(ranked[1].id).toBe("a-old")
    expect(ranked[0].priorityScore).toBeGreaterThan(ranked[1].priorityScore)
  })

  it("honours the limit option", async () => {
    alertRows = Array.from({ length: 5 }, (_, i) =>
      mkAlert({ id: `a-${i}`, severity: "high", alertType: "off_contract" }),
    )
    const ranked = await getRankedAlerts({ limit: 2 })
    expect(ranked).toHaveLength(2)
  })

  it("filters by status when provided", async () => {
    alertRows = [
      mkAlert({ id: "a-1", status: "new_alert" }),
      mkAlert({ id: "a-2", status: "resolved" }),
    ]
    const ranked = await getRankedAlerts({ statusFilter: "resolved" })
    expect(ranked.map((r) => r.id)).toEqual(["a-2"])
  })

  it("excludes alerts owned by other facilities", async () => {
    alertRows = [
      mkAlert({ id: "a-1", facilityId: "fac-1", severity: "high" }),
      mkAlert({ id: "a-foreign", facilityId: "fac-2", severity: "high" }),
    ]
    const ranked = await getRankedAlerts({ limit: 10 })
    expect(ranked.map((r) => r.id)).toEqual(["a-1"])
  })
})

describe("synthesizeAndPersistAlerts", () => {
  it("creates new alerts for novel conditions and resolves stale ones", async () => {
    const expDate = new Date()
    expDate.setDate(expDate.getDate() + 30)
    contractRows = [
      {
        id: "c-1",
        name: "Widget Supply",
        status: "active",
        expirationDate: expDate,
        annualValue: 500_000,
        vendorId: "v-1",
        vendor: { name: "Acme" },
        terms: [],
        periods: [],
      },
    ]
    cogRows = []
    rebateRows = []
    alertRows = [
      mkAlert({
        id: "stale-1",
        alertType: "off_contract",
        status: "new_alert",
        metadata: { dedupeKey: "off_contract:v-gone:po-gone" },
      }),
    ]

    const result = await synthesizeAndPersistAlerts()
    expect(result.created).toBe(1)
    expect(result.resolved).toBe(1)
    const stale = alertRows.find((r) => r.id === "stale-1")
    expect(stale?.status).toBe("resolved")
    expect(stale?.resolvedAt).not.toBeNull()
    const created = alertRows.find((r) => r.id.startsWith("new-"))
    expect(created?.alertType).toBe("expiring_contract")
    expect(created?.contractId).toBe("c-1")
    expect(logAuditMock).toHaveBeenCalled()
  })

  it("widens the expiring window from facility members' RenewalAlertSettings", async () => {
    const expDate = new Date()
    expDate.setDate(expDate.getDate() + 120)
    contractRows = [
      {
        id: "c-far",
        name: "Far-out Supply",
        status: "active",
        expirationDate: expDate,
        annualValue: 100_000,
        vendorId: "v-1",
        vendor: { name: "Acme" },
        terms: [],
        periods: [],
      },
    ]

    let result = await synthesizeAndPersistAlerts()
    expect(result.created).toBe(0)

    renewalAlertSettingsRows = [
      { expirationAlertDays: 60, renewalReminderDaysBefore: [180, 90, 30] },
    ]
    result = await synthesizeAndPersistAlerts()
    expect(result.created).toBe(1)
    const created = alertRows.find((r) => r.alertType === "expiring_contract")
    expect(created?.contractId).toBe("c-far")
  })

  it("raises one rebate_due alert from uncollected closed-period Rebate rows", async () => {
    contractRows = []
    cogRows = []
    alertRows = []
    const contract = {
      name: "Smith & Nephew Ortho",
      vendorId: "v-sn",
      vendor: { name: "Smith & Nephew" },
    }
    rebateRows = [
      {
        id: "r-1",
        contractId: "c-sn",
        payPeriodStart: new Date("2025-01-01"),
        payPeriodEnd: new Date("2025-03-31"),
        rebateEarned: 250_000,
        rebateCollected: 0,
        collectionDate: null,
        contract,
      },
      {
        id: "r-2",
        contractId: "c-sn",
        payPeriodStart: new Date("2025-04-01"),
        payPeriodEnd: new Date("2025-06-30"),
        rebateEarned: 285_078,
        rebateCollected: 0,
        collectionDate: null,
        contract,
      },
    ]
    const result = await synthesizeAndPersistAlerts()
    expect(result.created).toBe(1)
    const created = alertRows.find((r) => r.alertType === "rebate_due")
    expect(created?.contractId).toBe("c-sn")
    expect(created?.metadata).toMatchObject({ amount: 535_078 })
  })

  it("is a no-op when state matches existing alerts", async () => {
    contractRows = []
    cogRows = []
    rebateRows = []
    alertRows = []
    const result = await synthesizeAndPersistAlerts()
    expect(result).toEqual({ created: 0, updated: 0, resolved: 0 })
  })

  it("only pulls data scoped to the caller's facility", async () => {
    const { prisma } = await import("@/lib/db")
    contractRows = []
    cogRows = []
    rebateRows = []
    alertRows = []
    await synthesizeAndPersistAlerts()
    const contractCall = (prisma.contract.findMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0]
    expect(contractCall.where.OR).toEqual([
      { facilityId: "fac-1" },
      { contractFacilities: { some: { facilityId: "fac-1" } } },
    ])
    const cogCall = (prisma.cOGRecord.findMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0]
    expect(cogCall.where.facilityId).toBe("fac-1")
    const rebateCall = (
      prisma.rebate.findMany as ReturnType<typeof vi.fn>
    ).mock.calls[0][0]
    expect(rebateCall.where.contract.OR).toEqual([
      { facilityId: "fac-1" },
      { contractFacilities: { some: { facilityId: "fac-1" } } },
    ])
    expect(rebateCall.where.contract.rebates).toBeUndefined()
    expect(rebateCall.where.collectionDate).toBeUndefined()
    const alertCall = (prisma.alert.findMany as ReturnType<typeof vi.fn>)
      .mock.calls[0][0]
    expect(alertCall.where.facilityId).toBe("fac-1")
  })

  it("fires tier_threshold from the open-period projection, with the optimizer's gap", async () => {
    const { prisma } = await import("@/lib/db")
    const exp = new Date()
    exp.setFullYear(exp.getFullYear() + 2)
    const eff = new Date()
    eff.setFullYear(eff.getFullYear() - 1)
    const contract = {
      id: "c-tier",
      name: "Tiered Spine",
      status: "active",
      effectiveDate: eff,
      expirationDate: exp,
      annualValue: 0,
      vendorId: "v-1",
      additionalVendorIds: ["v-2"],
      vendor: { name: "Acme" },
      productCategory: null,
      contractFacilities: [],
      terms: [
        {
          id: "t-tier",
          termType: "spend_rebate",
          appliesTo: "all_products",
          categories: [],
          evaluationPeriod: "annual",
          effectiveStart: null,
          effectiveEnd: null,
          rebateMethod: "cumulative",
          tiers: [
            { tierNumber: 1, tierName: null, spendMin: 0, spendMax: 100_000, rebateValue: 0.02, rebateType: "percent_of_spend" },
            { tierNumber: 2, tierName: null, spendMin: 100_000, spendMax: null, rebateValue: 0.04, rebateType: "percent_of_spend" },
          ],
        },
      ],
    }
    contractRows = [contract]
    cogRows = []
    rebateRows = []
    alertRows = []
    termSpend = 5_000_000
    setOpenPeriodSpend((c) => (c.id === "c-tier" ? 90_000 : 0))
    const result = await synthesizeAndPersistAlerts()
    termSpend = 0
    expect(result.created).toBe(1)
    const created = alertRows.find((r) => r.alertType === "tier_threshold")
    expect(created?.metadata).toMatchObject({
      current_spend: 90_000,
      target_tier: 2,
      amount_needed: 10_000,
      tier_rebate: 4,
    })
    const accrual = contract as unknown as AccrualContract
    const projection = await loadContractOpenPeriodProjection(accrual, "fac-1", new Date(), "accrual")
    const state = openPeriodTermState(projection, "t-tier")!
    const optimizerGap = openPeriodStepForTerm(accrual.terms[0]!, state).spendGap
    expect(created?.metadata.amount_needed).toBe(optimizerGap)
    expect(prisma.cOGRecord.aggregate).not.toHaveBeenCalled()
    const projectionCall = (prisma.contract.findMany as ReturnType<typeof vi.fn>)
      .mock.calls.at(-1)![0]
    expect(projectionCall.where.AND[0].OR).toEqual([
      { facilityId: "fac-1" },
      { contractFacilities: { some: { facilityId: "fac-1" } } },
    ])
  })

  function ladderContract(id: string, name: string) {
    return {
      id,
      name,
      status: "active",
      effectiveDate: new Date(Date.now() - 400 * 86_400_000),
      expirationDate: new Date(Date.now() + 400 * 86_400_000),
      annualValue: 0,
      vendorId: "v-1",
      additionalVendorIds: [],
      vendor: { name: "Acme" },
      productCategory: null,
      contractFacilities: [],
      terms: [
        {
          id: `t-${id}`,
          termType: "spend_rebate",
          appliesTo: "all_products",
          categories: [],
          evaluationPeriod: "annual",
          effectiveStart: null,
          effectiveEnd: null,
          rebateMethod: "cumulative",
          tiers: [
            { tierNumber: 1, tierName: null, spendMin: 0, spendMax: 100_000, rebateValue: 0.02, rebateType: "percent_of_spend" },
            { tierNumber: 2, tierName: null, spendMin: 100_000, spendMax: null, rebateValue: 0.04, rebateType: "percent_of_spend" },
          ],
        },
      ],
    }
  }

  it("raises no tier_threshold when the contract has no open period", async () => {
    contractRows = [ladderContract("c-closed", "Closed Window")]
    cogRows = []
    rebateRows = []
    alertRows = []
    setOpenPeriodSpend(() => 99_000)
    await synthesizeAndPersistAlerts()
    const withOpenPeriod = alertRows.find((r) => r.alertType === "tier_threshold")
    expect(withOpenPeriod?.title).toBe('Within $1,000 of Tier 2 on "Closed Window"')

    alertRows = []
    setOpenPeriodSpend(() => 99_000)
    setNoOpenPeriod(["c-closed"])
    await synthesizeAndPersistAlerts()
    expect(alertRows.find((r) => r.alertType === "tier_threshold")).toBeUndefined()
  })

  it("keeps alerting for the rest of the facility when one contract's projection throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const expiring = new Date()
    expiring.setDate(expiring.getDate() + 30)
    contractRows = [
      ladderContract("c-ok", "Healthy Ladder"),
      ladderContract("c-bad", "Broken Ladder"),
      {
        id: "c-exp",
        name: "Expiring Supply",
        status: "active",
        effectiveDate: new Date(Date.now() - 400 * 86_400_000),
        expirationDate: expiring,
        annualValue: 0,
        vendorId: "v-2",
        additionalVendorIds: [],
        vendor: { name: "Beta" },
        productCategory: null,
        contractFacilities: [],
        terms: [],
      },
    ]
    cogRows = []
    rebateRows = []
    alertRows = [
      mkAlert({
        id: "tier-bad",
        alertType: "tier_threshold",
        contractId: "c-bad",
        metadata: { dedupeKey: "tier_threshold:c-bad:2" },
      }),
    ]
    setOpenPeriodSpend(() => 95_000)
    setOpenPeriodFailure(["c-bad"])

    await synthesizeAndPersistAlerts()

    const created = alertRows.filter((r) => r.id.startsWith("new-"))
    expect(created.map((r) => [r.alertType, r.contractId]).sort()).toEqual([
      ["expiring_contract", "c-exp"],
      ["tier_threshold", "c-ok"],
    ])
    expect(alertRows.find((r) => r.id === "tier-bad")?.status).toBe("new_alert")
    expect(errorSpy).toHaveBeenCalledWith(
      "[loadOpenPeriodTierBasis]",
      expect.any(Error),
      { facilityId: "fac-1", contractId: "c-bad" },
    )
    errorSpy.mockRestore()
  })

  it("updates an open alert in place when its amount changed", async () => {
    contractRows = []
    cogRows = [
      {
        id: "cog-1",
        poNumber: "PO-1",
        vendorId: "v-arthrex",
        vendorName: "ARTHREX INC",
        inventoryNumber: "AR-1",
        inventoryDescription: "Anchor",
        unitCost: 3_550_487.65,
        quantity: 1,
        extendedPrice: 3_550_487.65,
        contractPrice: null,
        matchStatus: "off_contract_item",
        transactionDate: new Date(Date.now() - 30 * 86_400_000),
      },
    ]
    rebateRows = []
    alertRows = [
      mkAlert({
        id: "open-arthrex",
        alertType: "off_contract",
        status: "read",
        title: "$13,534,960 off-contract spend from ARTHREX INC",
        metadata: {
          dedupeKey: "off_contract:v-arthrex:rollup",
          total_amount: 13_534_960.12,
        },
      }),
    ]
    const result = await synthesizeAndPersistAlerts()
    expect(result).toEqual({ created: 0, updated: 1, resolved: 0 })
    const row = alertRows.find((r) => r.id === "open-arthrex")!
    expect(row.status).toBe("read")
    expect(row.title).toBe(
      "$3,550,488 off-contract spend from ARTHREX INC in the last 12 months",
    )
    expect(row.metadata).toMatchObject({ total_amount: 3_550_487.65 })

    const again = await synthesizeAndPersistAlerts()
    expect(again).toEqual({ created: 0, updated: 0, resolved: 0 })
  })

  it("never resolves an alert the user already dismissed", async () => {
    contractRows = []
    cogRows = []
    rebateRows = []
    alertRows = [
      mkAlert({
        id: "dismissed-stale",
        alertType: "off_contract",
        status: "dismissed",
        metadata: { dedupeKey: "off_contract:v-gone:rollup" },
      }),
      mkAlert({
        id: "open-stale",
        alertType: "off_contract",
        status: "new_alert",
        metadata: { dedupeKey: "off_contract:v-old:rollup" },
      }),
    ]
    const { prisma } = await import("@/lib/db")
    const result = await synthesizeAndPersistAlerts()
    expect(result.resolved).toBe(1)
    const resolveCall = (prisma.alert.updateMany as ReturnType<typeof vi.fn>)
      .mock.calls.at(-1)![0]
    expect(resolveCall.where.status).toEqual({ in: ["new_alert", "read"] })
    expect(resolveCall.where.facilityId).toBe("fac-1")
    expect(alertRows.find((r) => r.id === "open-stale")?.status).toBe("resolved")
    expect(alertRows.find((r) => r.id === "dismissed-stale")?.status).toBe(
      "dismissed",
    )
  })
})
