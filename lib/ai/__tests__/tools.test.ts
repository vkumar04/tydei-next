import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    contractPeriod: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    cOGRecord: {
      groupBy: vi.fn(),
    },
    surgeonUsage: {
      findMany: vi.fn(),
    },
    alert: {
      findMany: vi.fn(),
    },
  },
}))

const projectionMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/contracts/open-period-projection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/contracts/open-period-projection")>()),
  loadContractOpenPeriodProjection: projectionMock,
}))

vi.mock("@/lib/alerts/vendor-proposal-filter", () => ({
  excludeVendorProposalAlerts: () => ({}),
}))

import { prisma } from "@/lib/db"
import { matchesWhere } from "@/tests/helpers/match-where"
import {
  buildVendorChatTools,
  buildFacilityChatTools,
} from "@/lib/ai/tools"
import { openPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"
import type { ContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"

const pr = prisma as unknown as {
  contract: {
    findFirst: ReturnType<typeof vi.fn>
    findMany: ReturnType<typeof vi.fn>
    count: ReturnType<typeof vi.fn>
  }
  contractPeriod: {
    findFirst: ReturnType<typeof vi.fn>
    findMany: ReturnType<typeof vi.fn>
  }
  cOGRecord: { groupBy: ReturnType<typeof vi.fn> }
  surgeonUsage: { findMany: ReturnType<typeof vi.fn> }
  alert: { findMany: ReturnType<typeof vi.fn> }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

const YEAR = 2026
const NOW = new Date(Date.UTC(YEAR, 5, 15, 12))

function ladderContract(overrides: Record<string, unknown> = {}) {
  return {
    id: "c-ladder",
    name: "Arthrex Preferred",
    status: "active",
    contractType: "usage",
    effectiveDate: new Date(Date.UTC(YEAR - 1, 0, 1)),
    expirationDate: new Date(Date.UTC(YEAR + 2, 0, 1)),
    facilityId: "lighthouse-surgical",
    vendorId: "vendor-stryker",
    complianceRate: null,
    currentMarketShare: null,
    vendor: { id: "vendor-stryker", name: "Arthrex" },
    productCategory: null,
    contractFacilities: [],
    terms: [
      {
        id: "t-ladder",
        termName: "Annual spend rebate",
        termType: "spend_rebate",
        rebateMethod: "cumulative",
        evaluationPeriod: "annual",
        effectiveStart: null,
        effectiveEnd: null,
        boundaryRule: "exclusive",
        tiers: [
          { tierNumber: 1, tierName: null, spendMin: 1_000_000, spendMax: null, rebateValue: 0.02, rebateType: "percent_of_spend" },
          { tierNumber: 2, tierName: null, spendMin: 5_300_000, spendMax: null, rebateValue: 0.03, rebateType: "percent_of_spend" },
        ],
      },
    ],
    rebates: [],
    ...overrides,
  }
}

function ladderProjection(tierSpend: number, share = 1): ContractOpenPeriodProjection {
  return {
    projected: 0,
    headline: 0,
    terms: [
      {
        termId: "t-ladder",
        periodStart: `${YEAR}-01-01T00:00:00.000Z`,
        periodEnd: `${YEAR}-12-31T23:59:59.999Z`,
        qualifyingSpend: tierSpend,
        payingSpend: tierSpend * share,
        tierSpend,
        share,
        tierAchieved: tierSpend >= 1_000_000 ? 1 : 0,
        rebatePercent: tierSpend >= 1_000_000 ? 2 : 0,
        projected: tierSpend >= 1_000_000 ? tierSpend * 0.02 * share : 0,
        latestSpendDate: null,
      },
    ],
  }
}

type ToolWithExecute = {
  execute: (
    args: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<unknown>
}

async function callTool(
  t: unknown,
  args: Record<string, unknown>,
): Promise<unknown> {
  const exec = (t as ToolWithExecute).execute
  return await exec(args, { toolCallId: "t1", messages: [] })
}

describe("buildVendorChatTools — cross-tenant scope", () => {
  const ctx = { vendorId: "vendor-stryker", userId: "u1", divisionIds: undefined }
  const OWN = {
    OR: [{ vendorId: "vendor-stryker" }, { additionalVendorIds: { has: "vendor-stryker" } }],
  }
  const tools = buildVendorChatTools(ctx)

  it("getContractPerformance: returns error for a contract owned by a different vendor", async () => {
    pr.contract.findFirst.mockResolvedValue(null)

    const result = await callTool(tools.getContractPerformance, {
      contractId: "medtronic-contract-cuid",
    })

    expect(result).toEqual({ error: "Contract not found" })
    expect(pr.contract.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: "medtronic-contract-cuid" }, { vendorId: "vendor-stryker" }] },
      }),
    )
  })

  it("getContractPerformance: returns the rebate ledger and the Calculations tab's open period, never ContractPeriod", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    const contract = ladderContract({
      rebates: [
        { payPeriodEnd: new Date(Date.UTC(YEAR - 1, 11, 31)), rebateEarned: 24_000, collectionDate: new Date(Date.UTC(YEAR, 1, 1)), rebateCollected: 20_000 },
        { payPeriodEnd: new Date(Date.UTC(YEAR, 2, 31)), rebateEarned: 6_000, collectionDate: null, rebateCollected: 0 },
      ],
    })
    pr.contract.findFirst.mockResolvedValue(contract)
    const projection = ladderProjection(1_997_850.54)
    projectionMock.mockResolvedValue(projection)

    const result = (await callTool(tools.getContractPerformance, {
      contractId: "c-ladder",
    })) as Record<string, unknown> & { openPeriod: Record<string, unknown> }

    const tab = openPeriodTierProgress(contract as never, projection, NOW, NOW)!
    expect(result).toMatchObject({
      contractId: "c-ladder",
      name: "Arthrex Preferred",
      rebateEarned: 30_000,
      rebateEarnedYTD: 6_000,
      rebateCollected: 20_000,
      rebateOutstanding: 10_000,
    })
    expect(result).not.toHaveProperty("recentPeriods")
    expect(result.openPeriod.currentSpend).toBe(tab.tierSpend)
    expect(result.openPeriod.spendToNextTier).toBe(tab.spendGap)
    expect(result.openPeriod.nextTierNumber).toBe(tab.nextTierNumber)
    expect(result.openPeriod.additionalRebateAtNextTier).toBe(tab.additional)
    expect(projectionMock).toHaveBeenCalledWith(expect.objectContaining({ id: "c-ladder" }), null, NOW, "contract")
    expect(pr.contractPeriod.findFirst).not.toHaveBeenCalled()
    expect(pr.contractPeriod.findMany).not.toHaveBeenCalled()
  })

  it("getMarketShareAnalysis: rejects facilityId where the vendor has no relationship", async () => {
    pr.contract.count.mockResolvedValue(0)

    const result = await callTool(tools.getMarketShareAnalysis, {
      facilityId: "foreign-facility",
    })

    expect(result).toEqual({ error: "No relationship with that facility" })
    expect(pr.contract.count).toHaveBeenCalledWith({
      where: { AND: [OWN, { facilityId: "foreign-facility" }] },
    })
    expect(pr.contract.findMany).not.toHaveBeenCalled()
  })

  it("getMarketShareAnalysis: returns matched year-to-date spend per primary contract", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    pr.contract.count.mockResolvedValue(1)
    pr.contract.findMany.mockResolvedValue([
      {
        id: "c-spine",
        name: "Stryker Spine MSO",
        facilityId: "lighthouse-id",
        contractFacilities: [{ facilityId: "lighthouse-community" }],
        productCategory: { name: "Spine" },
      },
    ])
    pr.cOGRecord.groupBy.mockResolvedValue([
      { contractId: "c-spine", _sum: { extendedPrice: 500_000 } },
    ])

    const result = await callTool(tools.getMarketShareAnalysis, {
      facilityId: "lighthouse-id",
    })

    expect(result).toMatchObject({
      contractCount: 1,
      totalSpend: 500_000,
      categories: [{ contractId: "c-spine", category: "Spine", spend: 500_000 }],
    })
    expect(pr.contract.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { vendorId: "vendor-stryker" },
            { facilityId: "lighthouse-id" },
            expect.objectContaining({ status: expect.anything() }),
          ],
        },
      }),
    )
    const where = pr.cOGRecord.groupBy.mock.calls[0][0].where
    expect(where).toMatchObject({
      contractId: { in: ["c-spine"] },
      matchStatus: { in: ["on_contract", "price_variance"] },
      facilityId: { in: ["lighthouse-id", "lighthouse-community"] },
      transactionDate: { gte: new Date(Date.UTC(YEAR, 0, 1)), lte: NOW },
    })
    expect(pr.contractPeriod.findMany).not.toHaveBeenCalled()
  })

  it("getRebateProjection: scopes the contract to the vendor's primary contracts and never reads ContractPeriod", async () => {
    pr.contract.findFirst.mockResolvedValue(null)

    const result = await callTool(tools.getRebateProjection, {
      contractId: "medtronic-contract-cuid",
    })

    expect(result).toEqual({ error: "Contract not found" })
    expect(pr.contract.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: "medtronic-contract-cuid" }, { vendorId: "vendor-stryker" }] },
      }),
    )
    expect(pr.contractPeriod.findFirst).not.toHaveBeenCalled()
    expect(projectionMock).not.toHaveBeenCalled()
  })

  it("getRebateProjection: gap, tier and additional rebate equal the vendor Calculations tab (wall clock, no feed date)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    const contract = ladderContract()
    pr.contract.findFirst.mockResolvedValue(contract)
    const projection = ladderProjection(494_008.33)
    projectionMock.mockResolvedValue(projection)

    const result = (await callTool(tools.getRebateProjection, {
      contractId: "c-ladder",
    })) as Record<string, unknown>

    const tab = openPeriodTierProgress(contract as never, projection, NOW, NOW)!
    expect(tab.nextTierNumber).toBe(1)
    expect(result.currentSpend).toBe(tab.tierSpend)
    expect(result.currentTierNumber).toBe(tab.currentTier)
    expect(result.nextTierNumber).toBe(tab.nextTierNumber)
    expect(result.nextTierSpendMin).toBe(tab.nextTierThreshold)
    expect(result.spendToNextTier).toBe(tab.spendGap)
    expect(result.spendToNextTier).toBeCloseTo(505_991.67, 2)
    expect(result.additionalRebateAtNextTier).toBe(tab.additional)
    expect(result.monthsToNextTier).toBe(tab.monthsToNextTier)
    expect(result).not.toHaveProperty("latestFeedDate")
    expect(projectionMock).toHaveBeenCalledWith(expect.objectContaining({ id: "c-ladder" }), null, NOW, "contract")
  })

  it("getRebateProjection: a period that opened on day 4 with $0 spend reports reach as not judgeable", async () => {
    const day4 = new Date(Date.UTC(YEAR, 0, 4, 12))
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(day4)
    pr.contract.findFirst.mockResolvedValue(ladderContract())
    projectionMock.mockResolvedValue(ladderProjection(0))

    const result = (await callTool(tools.getRebateProjection, {
      contractId: "c-ladder",
    })) as Record<string, unknown>

    expect(result.spendToNextTier).toBe(1_000_000)
    expect(result.nextTierNumber).toBe(1)
    expect(result.reachJudgeable).toBe(false)
    expect(result.reachableThisPeriod).toBeNull()
    expect(result.monthsToNextTier).toBeNull()

    const perf = (await callTool(tools.getContractPerformance, {
      contractId: "c-ladder",
    })) as { openPeriod: Record<string, unknown> }
    expect(perf.openPeriod.reachJudgeable).toBe(false)
    expect(perf.openPeriod.reachableThisPeriod).toBeNull()
    expect(perf.openPeriod.monthsToNextTier).toBeNull()
  })

  it("a failing load returns a fixed error to the model and logs the tool, vendor and contract", async () => {
    const err = new Error("connection to db.internal:5432 refused for vendor-medtronic")
    pr.contract.findFirst.mockRejectedValue(err)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    for (const name of ["getRebateProjection", "getContractPerformance"] as const) {
      const result = await callTool(tools[name], { contractId: "c-ladder" })
      expect(result).toEqual({
        error: `${name} could not load this data. Try again, or open the page in the app.`,
      })
      expect(JSON.stringify(result)).not.toContain("db.internal")
      expect(errorSpy).toHaveBeenCalledWith(`[ai-tool:${name}]`, err, {
        vendorId: "vendor-stryker",
        contractId: "c-ladder",
      })
    }

    pr.contract.count.mockRejectedValue(err)
    const share = await callTool(tools.getMarketShareAnalysis, { facilityId: "lighthouse-id" })
    expect(share).toEqual({
      error: "getMarketShareAnalysis could not load this data. Try again, or open the page in the app.",
    })
    expect(errorSpy).toHaveBeenCalledWith("[ai-tool:getMarketShareAnalysis]", err, {
      vendorId: "vendor-stryker",
      contractId: null,
    })
    errorSpy.mockRestore()
  })

  it("getRebateProjection: a step that adds no payable rebate reports no next tier", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    pr.contract.findFirst.mockResolvedValue(ladderContract())
    projectionMock.mockResolvedValue(ladderProjection(400_000, 0))

    const result = (await callTool(tools.getRebateProjection, {
      contractId: "c-ladder",
    })) as Record<string, unknown>

    expect(result.spendToNextTier).toBeNull()
    expect(result.nextTierNumber).toBeNull()
    expect(result.additionalRebateAtNextTier).toBeNull()
    expect(typeof result.noPayableStepReason).toBe("string")
  })

  it("vendor tool set does NOT include facility-only tools", () => {
    const keys = Object.keys(tools)
    expect(keys).not.toContain("getSpendAnalysis")
    expect(keys).not.toContain("getSurgeonPerformance")
    expect(keys).not.toContain("getOptimizationSuggestions")
    expect(keys).not.toContain("getRebateTotals")
  })
})

describe("buildVendorChatTools — getAlertsSummary scope", () => {
  type AlertRow = {
    id: string
    portalType: "facility" | "vendor"
    vendorId: string | null
    facilityId: string | null
    contractId: string | null
    contract: { vendorId: string; additionalVendorIds: string[]; vendorDivisionId: string | null } | null
    status: string
  }
  const grouped = { vendorId: "vendor-stryker", additionalVendorIds: ["vendor-zimmer"], vendorDivisionId: null }
  const zimmerOwn = { vendorId: "vendor-zimmer", additionalVendorIds: [], vendorDivisionId: null }
  const zimmerOtherDivision = { vendorId: "vendor-zimmer", additionalVendorIds: [], vendorDivisionId: "div-spine" }
  const base = { status: "new_alert", facilityId: null }
  const rows: AlertRow[] = [
    { ...base, id: "facility-alert", portalType: "facility", facilityId: "f1", vendorId: "vendor-zimmer", contractId: "c-own", contract: zimmerOwn },
    { ...base, id: "primary-alert", portalType: "vendor", vendorId: "vendor-stryker", contractId: "c-grp", contract: grouped },
    { ...base, id: "secondary-copy", portalType: "vendor", vendorId: "vendor-zimmer", contractId: "c-grp", contract: grouped },
    { ...base, id: "other-division", portalType: "vendor", vendorId: "vendor-zimmer", contractId: "c-spine", contract: zimmerOtherDivision },
    { ...base, id: "own-contract", portalType: "vendor", vendorId: "vendor-zimmer", contractId: "c-own", contract: zimmerOwn },
    { ...base, id: "own-no-contract", portalType: "vendor", vendorId: "vendor-zimmer", contractId: null, contract: null },
  ]

  function wireAlerts() {
    pr.alert.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      rows
        .filter((r) => matchesWhere(r, where))
        .map((r) => ({
          ...r,
          alertType: "expiring_contract",
          severity: "high",
          title: `title ${r.id}`,
          description: `description ${r.id}`,
          createdAt: new Date("2026-11-01"),
          vendor: null,
          contract: r.contract ? { name: r.id } : null,
        })),
    )
  }

  async function summaryIds(divisionIds: string[] | undefined): Promise<string[]> {
    wireAlerts()
    const tools = buildVendorChatTools({ vendorId: "vendor-zimmer", userId: "u1", divisionIds })
    const result = (await callTool(tools.getAlertsSummary, {})) as {
      topAlerts: { title: string }[]
    }
    return result.topAlerts.map((a) => a.title.replace("title ", "")).sort()
  }

  it("never returns facility-portal alerts", async () => {
    expect(await summaryIds(undefined)).not.toContain("facility-alert")
    expect(await summaryIds(["div-recon"])).not.toContain("facility-alert")
  })

  it("never gives a grouped secondary vendor the primary's alert or alerts on the grouped contract", async () => {
    const ids = await summaryIds(undefined)
    expect(ids).not.toContain("primary-alert")
    expect(ids).not.toContain("secondary-copy")
  })

  it("returns the vendor's own alerts, filtered by division", async () => {
    expect(await summaryIds(undefined)).toEqual(["other-division", "own-contract", "own-no-contract"])
    expect(await summaryIds(["div-recon"])).toEqual(["own-contract", "own-no-contract"])
  })
})

describe("buildFacilityChatTools — cross-tenant scope", () => {
  const ctx = { facilityId: "lighthouse-surgical", userId: "u2" }
  const tools = buildFacilityChatTools(ctx)

  it("getContractPerformance: scopes by facilityId from ctx (input cannot override)", async () => {
    pr.contract.findFirst.mockResolvedValue(null)

    const result = await callTool(tools.getContractPerformance, {
      contractId: "some-contract",
    })

    expect(result).toEqual({ error: "Contract not found" })
    const where = pr.contract.findFirst.mock.calls[0][0].where
    expect(where.id).toBe("some-contract")
    expect(matchesWhere({ id: "some-contract", facilityId: "lighthouse-surgical", contractFacilities: [] }, where)).toBe(true)
    expect(matchesWhere({ id: "some-contract", facilityId: "other-facility", contractFacilities: [] }, where)).toBe(false)
    expect(projectionMock).not.toHaveBeenCalled()
  })

  it("getContractPerformance and getRebateProjection read the rebate ledger and the open-period projection, never ContractPeriod", async () => {
    const asOfYear = new Date().getUTCFullYear()
    pr.contract.findFirst.mockResolvedValue({
      id: "c1",
      name: "Stryker Flex",
      status: "active",
      contractType: "usage",
      effectiveDate: new Date(Date.UTC(asOfYear - 1, 0, 1)),
      expirationDate: new Date(Date.UTC(asOfYear + 2, 0, 1)),
      facilityId: "lighthouse-surgical",
      vendor: { name: "Stryker" },
      productCategory: null,
      contractFacilities: [],
      terms: [
        {
          id: "t1",
          termName: "Spend rebate",
          termType: "spend_rebate",
          rebateMethod: "cumulative",
          tiers: [
            { tierNumber: 1, spendMin: 0, rebateValue: 0.02, rebateType: "percent_of_spend" },
            { tierNumber: 2, spendMin: 500_000, rebateValue: 0.03, rebateType: "percent_of_spend" },
          ],
        },
      ],
      rebates: [
        {
          rebateEarned: 1_000,
          rebateCollected: 400,
          payPeriodEnd: new Date(Date.UTC(asOfYear - 1, 5, 30)),
          collectionDate: new Date(Date.UTC(asOfYear - 1, 8, 1)),
        },
        {
          rebateEarned: 250,
          rebateCollected: 0,
          payPeriodEnd: new Date(Date.UTC(asOfYear, 0, 31)),
          collectionDate: null,
        },
      ],
    })
    projectionMock.mockResolvedValue({
      projected: 8_000,
      headline: 8_000,
      terms: [
        {
          termId: "t1",
          periodStart: `${asOfYear}-01-01T00:00:00.000Z`,
          periodEnd: `${asOfYear}-12-31T00:00:00.000Z`,
          qualifyingSpend: 400_000,
          payingSpend: 400_000,
          tierSpend: 400_000,
          share: 1,
          tierAchieved: 1,
          rebatePercent: 2,
          projected: 8_000,
          latestSpendDate: null,
        },
      ],
    })

    const perf = (await callTool(tools.getContractPerformance, { contractId: "c1" })) as Record<string, unknown>
    expect(pr.contractPeriod.findFirst).not.toHaveBeenCalled()
    expect(pr.contractPeriod.findMany).not.toHaveBeenCalled()
    expect(perf.rebateEarned).toBe(1_250)
    expect(perf.rebateCollected).toBe(400)
    expect(perf.rebateOutstanding).toBe(850)
    expect(perf.projectedOpenPeriodRebate).toBe(8_000)
    expect(perf).not.toHaveProperty("recentPeriods")

    const proj = (await callTool(tools.getRebateProjection, { contractId: "c1" })) as Record<string, unknown>
    expect(proj.projectedRebate).toBe(8_000)
    expect(proj.currentSpend).toBe(400_000)
    expect(proj.currentTierNumber).toBe(1)
    expect(proj.nextTierNumber).toBe(2)
    expect(proj.spendToNextTier).toBe(100_000)
    expect(proj.rebateEarned).toBe(1_250)
    expect(projectionMock).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }), "lighthouse-surgical", expect.any(Date), "accrual")
  })

  it("a contract that is not in force reports no open-period figures, never a null headline beside live term numbers", async () => {
    pr.contract.findFirst.mockResolvedValue({
      id: "c3",
      name: "Old Stryker",
      status: "expired",
      contractType: "usage",
      effectiveDate: new Date("2020-01-01T00:00:00Z"),
      expirationDate: new Date("2023-01-01T00:00:00Z"),
      facilityId: "lighthouse-surgical",
      vendor: { name: "Stryker" },
      productCategory: null,
      contractFacilities: [],
      terms: [{ id: "t1", termName: "Spend", termType: "spend_rebate", tiers: [] }],
      rebates: [
        { rebateEarned: 500, rebateCollected: 500, payPeriodEnd: new Date("2022-06-30T00:00:00Z"), collectionDate: new Date("2022-08-01T00:00:00Z") },
      ],
    })
    projectionMock.mockResolvedValue({
      projected: 10,
      headline: null,
      terms: [{ termId: "t1", periodStart: "2026-01-01T00:00:00.000Z", periodEnd: "2026-12-31T00:00:00.000Z", qualifyingSpend: 1, payingSpend: 1, tierSpend: 1, share: 1, tierAchieved: 1, rebatePercent: 1, projected: 10, latestSpendDate: null }],
    })
    const perf = (await callTool(tools.getContractPerformance, { contractId: "c3" })) as Record<string, unknown>
    expect(perf.openPeriods).toEqual([])
    expect(perf.projectedOpenPeriodRebate).toBeNull()
    expect(perf.rebateEarned).toBe(500)
    const proj = (await callTool(tools.getRebateProjection, { contractId: "c3" })) as Record<string, unknown>
    expect(proj.error).toBe("No open evaluation period for this contract")
    expect(proj).not.toHaveProperty("currentSpend")
    expect(projectionMock).not.toHaveBeenCalled()
  })

  it("getRebateProjection still reports a carve-out-only projection when no tiered term has an open period", async () => {
    pr.contract.findFirst.mockResolvedValue({
      id: "c2",
      name: "Stryker Flex",
      status: "active",
      contractType: "usage",
      effectiveDate: new Date("2020-01-01T00:00:00Z"),
      expirationDate: new Date("2099-01-01T00:00:00Z"),
      facilityId: "lighthouse-surgical",
      vendor: { name: "Stryker" },
      productCategory: null,
      contractFacilities: [],
      terms: [{ id: "t-carve", termName: "Carve-out", termType: "carve_out", tiers: [] }],
      rebates: [],
    })
    projectionMock.mockResolvedValue({ projected: 990.22, headline: 990.22, terms: [] })
    const proj = (await callTool(tools.getRebateProjection, { contractId: "c2" })) as Record<string, unknown>
    expect(proj).not.toHaveProperty("error")
    expect(proj.projectedRebate).toBe(990.22)
  })

  it("getSpendAnalysis: matched, contract-wide spend per contract in the window, scoped to the caller's facility", async () => {
    pr.contract.findMany.mockResolvedValue([
      {
        id: "c-stryker",
        name: "Stryker Spine",
        facilityId: "lighthouse-surgical",
        contractFacilities: [],
        vendor: { name: "Stryker" },
        productCategory: { name: "Spine" },
      },
      {
        id: "c-medtronic",
        name: "Medtronic Shared",
        facilityId: "lighthouse-community",
        contractFacilities: [{ facilityId: "lighthouse-surgical" }],
        vendor: { name: "Medtronic" },
        productCategory: null,
      },
      {
        id: "c-idle",
        name: "Idle",
        facilityId: "lighthouse-surgical",
        contractFacilities: [],
        vendor: { name: "Idle Vendor" },
        productCategory: null,
      },
    ])
    pr.cOGRecord.groupBy.mockImplementation(async ({ where }: { where: { contractId: { in: string[] } } }) =>
      [
        { contractId: "c-stryker", _sum: { extendedPrice: 100 } },
        { contractId: "c-medtronic", _sum: { extendedPrice: 50 } },
      ].filter((r) => where.contractId.in.includes(r.contractId)),
    )

    const result = await callTool(tools.getSpendAnalysis, {
      startDate: "2024-01-01",
      endDate: "2024-12-31",
    })

    expect(result).toMatchObject({
      totalSpend: 150,
      byVendor: { Stryker: 100, Medtronic: 50 },
      byCategory: { Spine: 100, Uncategorized: 50 },
      contracts: [
        { contractId: "c-stryker", spend: 100 },
        { contractId: "c-medtronic", spend: 50 },
      ],
    })
    const contractWhere = pr.contract.findMany.mock.calls[0][0].where
    expect(matchesWhere({ facilityId: "lighthouse-surgical", contractFacilities: [] }, contractWhere)).toBe(true)
    expect(matchesWhere({ facilityId: "other", contractFacilities: [] }, contractWhere)).toBe(false)
    const cogWheres = pr.cOGRecord.groupBy.mock.calls.map((c) => c[0].where)
    for (const where of cogWheres) {
      expect(where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
      expect(where.transactionDate).toEqual({
        gte: new Date("2024-01-01T00:00:00.000Z"),
        lte: new Date("2024-12-31T23:59:59.999Z"),
      })
    }
    expect(cogWheres).toContainEqual(
      expect.objectContaining({
        contractId: { in: ["c-medtronic"] },
        facilityId: { in: ["lighthouse-community", "lighthouse-surgical"] },
      }),
    )
    expect(pr.contractPeriod.findMany).not.toHaveBeenCalled()
  })

  it("getSpendAnalysis: refuses a malformed or inverted range without querying", async () => {
    expect(await callTool(tools.getSpendAnalysis, { startDate: "2024-13-01", endDate: "2024-12-31" })).toEqual({
      error: "Dates must be YYYY-MM-DD",
    })
    expect(await callTool(tools.getSpendAnalysis, { startDate: "2024-12-31", endDate: "2024-01-01" })).toEqual({
      error: "startDate must be on or before endDate",
    })
    expect(pr.contract.findMany).not.toHaveBeenCalled()
  })

  it("getContractPerformance and getRebateProjection never present a step that pays nothing as a next tier", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    pr.contract.findFirst.mockResolvedValue(ladderContract())
    projectionMock.mockResolvedValue(ladderProjection(400_000, 0))

    const perf = (await callTool(tools.getContractPerformance, { contractId: "c-ladder" })) as {
      openPeriods: Record<string, unknown>[]
    }
    expect(perf.openPeriods).toHaveLength(1)
    expect(perf.openPeriods[0]).toMatchObject({
      nextTierNumber: null,
      nextTierSpendMin: null,
      spendToNextTier: null,
      additionalRebateAtNextTier: null,
    })
    expect(typeof perf.openPeriods[0]!.noPayableStepReason).toBe("string")

    const proj = (await callTool(tools.getRebateProjection, { contractId: "c-ladder" })) as Record<string, unknown>
    expect(proj.nextTierNumber).toBeNull()
    expect(proj.spendToNextTier).toBeNull()
    expect(typeof proj.noPayableStepReason).toBe("string")
  })

  it("getContractPerformance still reports a next tier that adds payable rebate", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    pr.contract.findFirst.mockResolvedValue(ladderContract())
    projectionMock.mockResolvedValue(ladderProjection(400_000))

    const perf = (await callTool(tools.getContractPerformance, { contractId: "c-ladder" })) as {
      openPeriods: Record<string, unknown>[]
    }
    expect(perf.openPeriods[0]).toMatchObject({
      nextTierNumber: 1,
      spendToNextTier: 600_000,
      noPayableStepReason: null,
    })
  })

  it("a failing load returns a fixed error to the model and logs the tool and facility", async () => {
    const err = new Error("relation \"cog_record\" does not exist at 10.0.0.4")
    pr.contract.findMany.mockRejectedValue(err)
    pr.contract.findFirst.mockRejectedValue(err)
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    for (const [name, args] of [
      ["getSpendAnalysis", { startDate: "2026-01-01", endDate: "2026-06-30" }],
      ["getOptimizationSuggestions", {}],
      ["getContractPerformance", { contractId: "c-ladder" }],
      ["getRebateProjection", { contractId: "c-ladder" }],
    ] as const) {
      const result = await callTool(tools[name], args)
      expect(result).toEqual({
        error: `${name} could not load this data. Try again, or open the page in the app.`,
      })
      expect(JSON.stringify(result)).not.toContain("10.0.0.4")
      expect(errorSpy).toHaveBeenCalledWith(
        `[ai-tool:${name}]`,
        err,
        expect.objectContaining({ facilityId: "lighthouse-surgical" }),
      )
    }
    expect(errorSpy).toHaveBeenCalledWith("[ai-tool:getRebateProjection]", err, {
      facilityId: "lighthouse-surgical",
      contractId: "c-ladder",
    })
    errorSpy.mockRestore()
  })

  it("getSurgeonPerformance: scopes by ctx.facilityId, not by any input facilityId", async () => {
    pr.surgeonUsage.findMany.mockResolvedValue([])

    await callTool(tools.getSurgeonPerformance, { surgeonName: null })

    expect(pr.surgeonUsage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          facilityId: "lighthouse-surgical",
        }),
      }),
    )
  })

  it("facility tool set does NOT include vendor-only tools (getMarketShareAnalysis)", () => {
    const keys = Object.keys(tools)
    expect(keys).not.toContain("getMarketShareAnalysis")
  })

  it("getOptimizationSuggestions: the optimizer's in-force contracts at the caller's facility", async () => {
    pr.contract.findMany.mockResolvedValue([])

    const result = await callTool(tools.getOptimizationSuggestions, {})

    expect(result).toMatchObject({ suggestions: [], couldNotProject: [] })
    const where = pr.contract.findMany.mock.calls[0][0].where
    expect(matchesWhere({ facilityId: "lighthouse-surgical", contractFacilities: [] }, { OR: where.OR })).toBe(true)
    expect(matchesWhere({ facilityId: "other", contractFacilities: [] }, { OR: where.OR })).toBe(false)
    expect(where).toMatchObject({
      status: { in: ["active", "expiring"] },
      expirationDate: { gt: expect.any(Date) },
      terms: { some: { tiers: { some: {} } } },
    })
    expect(pr.contractPeriod.findMany).not.toHaveBeenCalled()
  })

  it("getOptimizationSuggestions: current spend, gap, target tier and additional rebate equal openPeriodTierProgress", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    const contract = ladderContract()
    pr.contract.findMany.mockResolvedValue([contract])
    const projection = ladderProjection(1_997_850.54)
    projectionMock.mockResolvedValue(projection)

    const result = (await callTool(tools.getOptimizationSuggestions, {})) as {
      suggestions: Record<string, unknown>[]
    }

    const progress = openPeriodTierProgress(contract as never, projection, NOW, null)!
    expect(result.suggestions).toHaveLength(1)
    const [s] = result.suggestions
    expect(s).toMatchObject({
      contractId: "c-ladder",
      contractName: "Arthrex Preferred",
      vendor: "Arthrex",
      termName: "Annual spend rebate",
      periodStart: `${YEAR}-01-01`,
    })
    expect(s.currentSpend).toBe(progress.tierSpend)
    expect(s.currentTier).toBe(progress.currentTier)
    expect(s.targetTier).toBe(progress.nextTierNumber)
    expect(s.targetTierThreshold).toBe(progress.nextTierThreshold)
    expect(s.spendToTargetTier).toBe(progress.spendGap)
    expect(s.spendToTargetTier).toBeCloseTo(3_302_149.46, 2)
    expect(s.additionalRebateAtTargetTier).toBe(progress.additional)
    expect(projectionMock).toHaveBeenCalledWith(expect.objectContaining({ id: "c-ladder" }), "lighthouse-surgical", NOW, "accrual")
  })

  it("getOptimizationSuggestions: skips a step that adds no payable rebate and names contracts it could not project", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    const carved = ladderContract({ id: "c-carved", name: "All carve-out" })
    const broken = ladderContract({ id: "c-broken", name: "Broken" })
    pr.contract.findMany.mockResolvedValue([carved, broken])
    projectionMock.mockImplementation(async (c: { id: string }) => {
      if (c.id === "c-broken") throw new Error("boom")
      return ladderProjection(400_000, 0)
    })
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const result = (await callTool(tools.getOptimizationSuggestions, {})) as {
      suggestions: unknown[]
      couldNotProject: unknown[]
    }

    expect(result.suggestions).toEqual([])
    expect(result.couldNotProject).toEqual([{ contractId: "c-broken", contractName: "Broken" }])
    errorSpy.mockRestore()
  })
})

describe("calculateProspectiveRebate (no DB / no auth)", () => {
  it("returns yearly breakdown without any DB call", async () => {
    const tools = buildVendorChatTools({ vendorId: "v1", userId: "u1", divisionIds: undefined })
    const result = await callTool(tools.calculateProspectiveRebate, {
      annualSpend: 1_000_000,
      rebateRate: 3,
      contractYears: 2,
      growthRate: null,
    })
    expect(result).toMatchObject({
      totalProjectedRebate: 60_000,
      averageAnnualRebate: 30_000,
    })
    expect(pr.contract.findFirst).not.toHaveBeenCalled()
  })
})

describe("chat route schema accepts both content and parts shapes", () => {
  const { z } = require("zod") as typeof import("zod")
  const schema = z.object({
    messages: z.array(
      z
        .object({
          id: z.string(),
          role: z.enum(["user", "assistant", "system"]),
          content: z.string().optional(),
          parts: z
            .array(z.object({ type: z.string() }).passthrough())
            .optional(),
        })
        .passthrough()
        .refine(
          (m: { content?: string; parts?: unknown[] }) =>
            typeof m.content === "string" || Array.isArray(m.parts),
          { message: "message must have content or parts" },
        ),
    ),
    portalType: z.enum(["facility", "vendor"]),
  })

  it("accepts messages with only `parts` (AI SDK v6 useChat shape)", () => {
    const result = schema.safeParse({
      messages: [
        {
          id: "m1",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
      portalType: "vendor",
    })
    expect(result.success).toBe(true)
  })

  it("accepts messages with only `content` (legacy shape)", () => {
    const result = schema.safeParse({
      messages: [{ id: "m1", role: "user", content: "hello" }],
      portalType: "facility",
    })
    expect(result.success).toBe(true)
  })

  it("accepts messages with both `content` and `parts`", () => {
    const result = schema.safeParse({
      messages: [
        {
          id: "m1",
          role: "user",
          content: "hello",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
      portalType: "vendor",
    })
    expect(result.success).toBe(true)
  })

  it("rejects messages with neither `content` nor `parts`", () => {
    const result = schema.safeParse({
      messages: [{ id: "m1", role: "user" }],
      portalType: "vendor",
    })
    expect(result.success).toBe(false)
  })
})
