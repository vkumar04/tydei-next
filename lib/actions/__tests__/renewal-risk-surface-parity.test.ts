import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { ContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"

type AlertRow = { contractId: string; facilityId: string; portalType: string; status: string }
type LineRow = {
  facilityId: string
  vendorId: string
  variancePercent: number | null
  createdAt: Date
  invoiceStatus?: string
}
type InWhere = { in: string[] }

const NOW = new Date("2026-12-01T12:00:00Z")

const spendTier = (tierNumber: number, spendMin: number, rebateValue: number) => ({
  id: `tier-${tierNumber}`,
  termId: "t-spend",
  tierNumber,
  tierName: null,
  spendMin,
  spendMax: null,
  rebateType: "percent_of_spend",
  rebateValue,
})

const contractRow = {
  id: "c-risk",
  name: "Risk Co",
  facilityId: "fac-1",
  vendorId: "v-1",
  additionalVendorIds: [] as string[],
  vendorDivisionId: null,
  contractType: "usage",
  status: "active",
  effectiveDate: new Date("2024-01-01T00:00:00Z"),
  expirationDate: new Date("2027-02-15T00:00:00Z"),
  complianceRate: 72 as number | null,
  annualValue: 1_000_000 as number | null,
  productCategory: null,
  contractFacilities: [{ facilityId: "fac-2" }],
  terms: [
    {
      id: "t-spend",
      termType: "spend_rebate",
      rebateMethod: "cumulative",
      evaluationPeriod: "annual",
      effectiveStart: null,
      effectiveEnd: null,
      appliesTo: "all_products",
      categories: [] as string[],
      growthOnly: false,
      spendBaseline: null,
      createdAt: new Date("2024-01-01T00:00:00Z"),
      tiers: [spendTier(1, 0, 0.02), spendTier(2, 1_000_000, 0.04)],
    },
  ],
}

const alerts: AlertRow[] = [
  { contractId: "c-risk", facilityId: "fac-1", portalType: "facility", status: "new_alert" },
  { contractId: "c-risk", facilityId: "fac-2", portalType: "facility", status: "new_alert" },
  { contractId: "c-risk", facilityId: "fac-1", portalType: "facility", status: "read" },
  { contractId: "c-risk", facilityId: "fac-other", portalType: "facility", status: "new_alert" },
  { contractId: "c-risk", facilityId: "fac-1", portalType: "vendor", status: "new_alert" },
  { contractId: "c-elsewhere", facilityId: "fac-1", portalType: "facility", status: "new_alert" },
]

const lines: LineRow[] = [
  { facilityId: "fac-1", vendorId: "v-1", variancePercent: -4, createdAt: new Date("2026-11-01") },
  { facilityId: "fac-2", vendorId: "v-1", variancePercent: 6, createdAt: new Date("2026-10-01") },
  { facilityId: "fac-1", vendorId: "v-1", variancePercent: null, createdAt: new Date("2026-11-02") },
  { facilityId: "fac-1", vendorId: "v-competitor", variancePercent: 90, createdAt: new Date("2026-11-03") },
  { facilityId: "fac-other", vendorId: "v-1", variancePercent: 80, createdAt: new Date("2026-11-04") },
  { facilityId: "fac-1", vendorId: "v-2", variancePercent: 50, createdAt: new Date("2026-11-05") },
]

const rebateRows: Array<{ contractId: string; rebateEarned: number; payPeriodEnd: Date }> = []

const has = (where: InWhere | undefined, v: string) => !where || where.in.includes(v)

vi.mock("@/lib/db", () => ({
  prisma: {
    member: {
      findFirst: vi.fn(async () => ({
        organization: { facility: actor.side === "facility" ? { id: "fac-1" } : null, vendor: actor.side === "vendor" ? { id: "v-1" } : null },
      })),
    },
    contract: {
      findFirst: vi.fn(async () => contractRow),
      findFirstOrThrow: vi.fn(async () => contractRow),
      findMany: vi.fn(async () => [contractRow]),
    },
    alert: {
      count: vi.fn(
        async ({ where }: { where: { contractId: string; facilityId: InWhere; portalType: string; status: string } }) =>
          alerts.filter(
            (a) =>
              a.contractId === where.contractId &&
              has(where.facilityId, a.facilityId) &&
              a.portalType === where.portalType &&
              a.status === where.status,
          ).length,
      ),
    },
    rebate: {
      findMany: vi.fn(async ({ where }: { where: { contractId: string } }) =>
        rebateRows
          .filter((r) => r.contractId === where.contractId)
          .map((r) => ({ rebateEarned: r.rebateEarned, payPeriodEnd: r.payPeriodEnd })),
      ),
    },
    invoiceLineItem: {
      findMany: vi.fn(
        async ({
          where,
          take,
        }: {
          where: { invoice: { facilityId: InWhere; vendorId: InWhere; status?: { not: string } } }
          take: number
        }) =>
          lines
            .filter(
              (l) =>
                l.variancePercent !== null &&
                has(where.invoice.facilityId, l.facilityId) &&
                has(where.invoice.vendorId, l.vendorId) &&
                (where.invoice.status === undefined || l.invoiceStatus !== where.invoice.status.not),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, take)
            .map((l) => ({ variancePercent: l.variancePercent })),
      ),
    },
  },
}))

const actor: { side: "facility" | "vendor" } = { side: "facility" }

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "u-1" } })),
  requireFacility: vi.fn(async () => ({ user: { id: "u-1" }, facility: { id: "fac-1" } })),
}))

vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => undefined),
  requireVendorDivisionScope: vi.fn(async () => ({ user: { id: "u-2" }, vendor: { id: "v-1" }, divisionIds: undefined })),
}))

vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

const projectionCalls: Array<string | null> = []
const closedShare = { value: 1 }
vi.mock("@/lib/contracts/open-period-projection", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/contracts/open-period-projection")>()
  return {
    ...actual,
    loadContractOpenPeriodProjection: async (
      _contract: unknown,
      callerFacilityId: string | null,
    ): Promise<ContractOpenPeriodProjection> => {
      projectionCalls.push(callerFacilityId)
      return {
        projected: 0,
        headline: null,
        terms: [
          {
            termId: "t-spend",
            periodStart: "2026-01-01T00:00:00.000Z",
            periodEnd: "2026-12-31T23:59:59.999Z",
            qualifyingSpend: 400_000,
            payingSpend: 400_000,
            tierSpend: 400_000,
            share: 1,
            tierAchieved: 1,
            rebatePercent: 2,
            projected: 8_000,
            latestSpendDate: "2026-11-28T00:00:00.000Z",
          },
        ],
        lastClosed: [
          {
            termId: "t-spend",
            periodStart: "2025-01-01T00:00:00.000Z",
            periodEnd: "2025-12-31T23:59:59.999Z",
            tierSpend: 750_000,
            coverage: 1,
            share: closedShare.value,
          },
        ],
      }
    },
  }
})

import { getContractPerformance } from "@/lib/actions/contracts/performance-read"
import { getRenewalRisk } from "@/lib/actions/analytics/renewal-risk"
import { getVendorRenewalRiskBatch } from "@/lib/actions/analytics/vendor-renewal-risk-batch"

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  actor.side = "facility"
  projectionCalls.length = 0
  closedShare.value = 1
  contractRow.additionalVendorIds = []
  contractRow.complianceRate = 72
  contractRow.annualValue = 1_000_000
  rebateRows.length = 0
  rebateRows.push(
    { contractId: "c-risk", rebateEarned: 10_000, payPeriodEnd: new Date("2025-12-31T00:00:00Z") },
    { contractId: "c-risk", rebateEarned: 999_999, payPeriodEnd: new Date("2026-12-31T00:00:00Z") },
    { contractId: "c-elsewhere", rebateEarned: 500_000, payPeriodEnd: new Date("2025-12-31T00:00:00Z") },
  )
})

const RESPONSIVENESS_POINTS = (8 / 24) * 100 * 0.15

afterEach(() => {
  vi.useRealTimers()
})

describe("renewal risk is one number on every surface (v0 six-factor formula)", () => {
  it("the contract detail page, facility analytics and the vendor batch score a single-vendor contract identically", async () => {
    const detail = (await getContractPerformance("c-risk")).renewalRisk
    const analytics = await getRenewalRisk("c-risk")
    actor.side = "vendor"
    const batch = (await getVendorRenewalRiskBatch(["c-risk"]))["c-risk"]

    const daysScore = 50
    const complianceScore = 100 - 72
    const varianceScore = ((4 + 6) / 2) * 10
    const issuesScore = 2 * 10
    const utilizationScore = 100 - (10_000 / (1_000_000 * 0.04)) * 100
    const expected =
      daysScore * 0.2 +
      complianceScore * 0.25 +
      varianceScore * 0.2 +
      RESPONSIVENESS_POINTS +
      utilizationScore * 0.1 +
      issuesScore * 0.1

    expect(expected).toBeCloseTo(41.5, 9)
    expect(detail!.riskScore).toBeCloseTo(expected, 9)
    expect(analytics.riskScore).toBe(detail!.riskScore)
    expect(batch!.riskScore).toBe(detail!.riskScore)
    expect(new Set([detail!.riskLevel, analytics.riskLevel, batch!.riskLevel])).toEqual(new Set(["medium"]))
  })

  it("uses 50 for a missing compliance rate and for an unknown utilization ceiling", async () => {
    contractRow.complianceRate = null
    contractRow.annualValue = null
    const detail = (await getContractPerformance("c-risk")).renewalRisk!
    const analytics = await getRenewalRisk("c-risk")
    const expected = 50 * 0.2 + 50 * 0.25 + 50 * 0.2 + RESPONSIVENESS_POINTS + 50 * 0.1 + 20 * 0.1
    expect(detail.riskScore).toBeCloseTo(expected, 9)
    expect(analytics.riskScore).toBe(detail.riskScore)
    actor.side = "vendor"
    const batch = (await getVendorRenewalRiskBatch(["c-risk"]))["c-risk"]!
    expect(batch.riskScore).toBe(detail.riskScore)
    expect(batch.riskLevel).toBe(detail.riskLevel)
  })

  it("leaves void invoices out of the variance input on every surface", async () => {
    const before = (await getContractPerformance("c-risk")).renewalRisk!
    lines.push({
      facilityId: "fac-1",
      vendorId: "v-1",
      variancePercent: 95,
      createdAt: new Date("2026-11-20"),
      invoiceStatus: "void",
    })
    try {
      const detail = (await getContractPerformance("c-risk")).renewalRisk!
      const analytics = await getRenewalRisk("c-risk")
      actor.side = "vendor"
      const batch = (await getVendorRenewalRiskBatch(["c-risk"]))["c-risk"]!
      expect(detail.riskScore).toBeCloseTo(before.riskScore, 9)
      expect(analytics.riskScore).toBe(detail.riskScore)
      expect(batch.riskScore).toBe(detail.riskScore)
    } finally {
      lines.pop()
    }
  })

  it("the vendor batch reads only the contract's vendor invoices at its facilities and the facilities' own open alerts", async () => {
    const { prisma } = await import("@/lib/db")
    actor.side = "vendor"
    await getVendorRenewalRiskBatch(["c-risk"])
    expect(vi.mocked(prisma.invoiceLineItem.findMany).mock.calls.at(-1)![0]!.where).toMatchObject({
      invoice: { facilityId: { in: ["fac-1", "fac-2"] }, vendorId: { in: ["v-1"] } },
    })
    expect(vi.mocked(prisma.alert.count).mock.calls.at(-1)![0]!.where).toMatchObject({
      contractId: "c-risk",
      facilityId: { in: ["fac-1", "fac-2"] },
      portalType: "facility",
      status: "new_alert",
    })
  })

  it("on a grouped contract the vendor batch reads only the caller vendor's invoices, so it may score lower risk than the facility surfaces", async () => {
    contractRow.additionalVendorIds = ["v-2"]
    const detail = (await getContractPerformance("c-risk")).renewalRisk!
    const analytics = await getRenewalRisk("c-risk")
    actor.side = "vendor"
    const batch = (await getVendorRenewalRiskBatch(["c-risk"]))["c-risk"]!
    const vendorAnalytics = await getRenewalRisk("c-risk")

    const others = 50 * 0.2 + (100 - 72) * 0.25 + RESPONSIVENESS_POINTS + 75 * 0.1 + 2 * 10 * 0.1
    const facilityVariance = Math.min(((50 + 4 + 6) / 3) * 10, 100)
    const vendorVariance = ((4 + 6) / 2) * 10
    expect(detail.riskScore).toBeCloseTo(others + facilityVariance * 0.2, 9)
    expect(analytics.riskScore).toBe(detail.riskScore)
    expect(batch.riskScore).toBeCloseTo(others + vendorVariance * 0.2, 9)
    expect(vendorAnalytics.riskScore).toBe(batch.riskScore)
    expect(batch.riskScore).toBeLessThan(detail.riskScore)
  })

  it("the vendor batch limits invoice lines to the caller's visible divisions", async () => {
    const { prisma } = await import("@/lib/db")
    const { requireVendorDivisionScope } = await import("@/lib/divisions/caller-divisions")
    vi.mocked(requireVendorDivisionScope).mockResolvedValueOnce({
      user: { id: "u-2" },
      vendor: { id: "v-1" },
      divisionIds: ["div-1"],
    } as unknown as Awaited<ReturnType<typeof requireVendorDivisionScope>>)
    actor.side = "vendor"
    await getVendorRenewalRiskBatch(["c-risk"])
    const where = vi.mocked(prisma.invoiceLineItem.findMany).mock.calls.at(-1)![0]!.where as {
      invoice: { vendorId: unknown; OR: Array<Record<string, unknown>> }
    }
    expect(where.invoice.vendorId).toEqual({ in: ["v-1"] })
    expect(where.invoice.OR[0]).toEqual({ purchaseOrderId: null })
    expect(where.invoice.OR[1]).toHaveProperty("purchaseOrder")
  })

  it("rejects a vendor batch over the contract-id cap", async () => {
    actor.side = "vendor"
    const ids = Array.from({ length: 201 }, (_, i) => `c-${i}`)
    await expect(getVendorRenewalRiskBatch(ids)).rejects.toThrow(/at most 200/)
    await expect(getVendorRenewalRiskBatch([42 as unknown as string])).rejects.toThrow(/at most 200/)
  })

  it("utilization is lifetime earned (ended pay periods) against annual value at the top tier rate, not the last closed period", async () => {
    const { prisma } = await import("@/lib/db")
    await getRenewalRisk("c-risk")
    expect(projectionCalls).toEqual([])
    expect(vi.mocked(prisma.rebate.findMany).mock.calls.at(-1)![0]!.where).toEqual({ contractId: "c-risk" })
    rebateRows.push({ contractId: "c-risk", rebateEarned: 30_000, payPeriodEnd: new Date("2026-06-30T00:00:00Z") })
    const full = await getRenewalRisk("c-risk")
    const base = 50 * 0.2 + (100 - 72) * 0.25 + 50 * 0.2 + RESPONSIVENESS_POINTS + 2 * 10 * 0.1
    expect(full.riskScore).toBeCloseTo(base, 9)
  })
})
