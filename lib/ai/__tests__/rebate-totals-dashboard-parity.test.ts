import { describe, it, expect, vi, beforeEach } from "vitest"

type RebateRow = {
  id: string
  contractId: string
  payPeriodEnd: Date | null
  rebateEarned: number
  collectionDate: Date | null
  rebateCollected: number
  contract: {
    id: string
    contractType: string
    tieInCapitalContractId: string | null
    vendorId: string
    facilityId: string | null
  }
}

const { state, isLedgerQuery } = vi.hoisted(() => ({
  state: { rebates: [] as unknown[] },
  isLedgerQuery: (where: unknown): boolean => {
    const or = (where as { contract?: { OR?: unknown[] } } | undefined)?.contract?.OR
    return Array.isArray(or) && or.some((o) => typeof o === "object" && o !== null && "tieInCapitalContractId" in o)
  },
}))

const CONTRACT_NAMES: Record<string, { name: string; vendor: string }> = {
  "c-usage": { name: "Smith & Nephew Rebate Agreement", vendor: "SMITH & NEPHEW INC" },
  "c-tie-in": { name: "Stryker Flex", vendor: "Stryker" },
  "c-arthrex": { name: "Arthrex Preferred", vendor: "Arthrex" },
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async (args?: { select?: Record<string, unknown>; where?: { AND?: unknown[] } }) => {
        if (args?.select?.rebates) return []
        if (args?.select?.capitalLineItems) {
          const ids = (args.where as unknown as { id: { in: string[] } }).id.in
          return ids.map((id) => ({
            id,
            vendorId: "v-stryker",
            facilityId: "fac-1",
            contractType: "tie_in",
            totalValue: 0,
            capitalLineItems: [],
            payments: [],
            creditEntries: [],
          }))
        }
        if (args?.select?.name) {
          const ids = ((args.where?.AND ?? [])[1] as { id: { in: string[] } }).id.in
          return ids.map((id) => ({ id, name: CONTRACT_NAMES[id]!.name, vendor: { name: CONTRACT_NAMES[id]!.vendor } }))
        }
        return []
      }),
    },
    cOGRecord: {
      groupBy: vi.fn(async () => []),
      aggregate: vi.fn(async () => ({ _sum: { extendedPrice: 0 } })),
      findMany: vi.fn(async () => []),
    },
    rebate: {
      findMany: vi.fn(async (args?: { where?: unknown }) => {
        if (!isLedgerQuery(args?.where)) return state.rebates
        const ids = (args!.where as { contract: { OR: Array<{ id?: { in: string[] } }> } }).contract.OR[0]?.id?.in ?? []
        return (state.rebates as Array<{ contractId: string }>).filter((r) => ids.includes(r.contractId))
      }),
    },
    alert: {
      findMany: vi.fn(async () => []),
    },
  },
}))

import { prisma } from "@/lib/db"
import { loadDashboardKPISummary } from "@/lib/dashboard/kpi-summary"
import { buildFacilityChatTools } from "@/lib/ai/tools"
import type { FacilityAiRebateTotals } from "@/lib/ai/facility-rebate-totals"

const REF = new Date("2026-12-04T12:00:00.000Z")
const usage = { id: "c-usage", contractType: "usage", tieInCapitalContractId: null, vendorId: "v-sn", facilityId: "fac-1" }
const tieIn = { id: "c-tie-in", contractType: "tie_in", tieInCapitalContractId: null, vendorId: "v-stryker", facilityId: "fac-1" }
const arthrex = { id: "c-arthrex", contractType: "usage", tieInCapitalContractId: null, vendorId: "v-arthrex", facilityId: "fac-1" }

function rows(): RebateRow[] {
  return [
    { id: "r-0", contractId: "c-usage", payPeriodEnd: new Date("2026-05-31T00:00:00Z"), rebateEarned: 498_878.39, collectionDate: null, rebateCollected: 0, contract: usage },
    { id: "r-1", contractId: "c-usage", payPeriodEnd: new Date("2025-05-31T00:00:00Z"), rebateEarned: 420_612.97, collectionDate: null, rebateCollected: 0, contract: usage },
    { id: "r-2", contractId: "c-tie-in", payPeriodEnd: new Date("2026-03-31T00:00:00Z"), rebateEarned: 14_501.53, collectionDate: new Date("2026-04-15T00:00:00Z"), rebateCollected: 14_501.53, contract: tieIn },
    { id: "r-3", contractId: "c-tie-in", payPeriodEnd: new Date("2024-12-31T00:00:00Z"), rebateEarned: 564_359.14, collectionDate: new Date("2025-02-01T00:00:00Z"), rebateCollected: 564_359.14, contract: tieIn },
    { id: "r-4", contractId: "c-arthrex", payPeriodEnd: new Date("2025-12-31T00:00:00Z"), rebateEarned: 287_408, collectionDate: new Date("2026-02-01T00:00:00Z"), rebateCollected: 287_408, contract: arthrex },
    { id: "r-5", contractId: "c-arthrex", payPeriodEnd: new Date("2025-12-31T00:00:00Z"), rebateEarned: -9_438.37, collectionDate: null, rebateCollected: 0, contract: arthrex },
    { id: "r-6", contractId: "c-arthrex", payPeriodEnd: new Date("2026-12-31T00:00:00Z"), rebateEarned: 40_000, collectionDate: new Date("2026-11-01T00:00:00Z"), rebateCollected: 5_000, contract: arthrex },
  ]
}

const rebateFindMany = vi.mocked(prisma.rebate.findMany)

beforeEach(() => {
  vi.clearAllMocks()
  state.rebates = rows()
})

type BothWindows = FacilityAiRebateTotals & Required<Pick<FacilityAiRebateTotals, "yearToDate" | "lifetime">>

async function windowed(window: "ytd" | "lifetime" | null): Promise<FacilityAiRebateTotals> {
  const tools = buildFacilityChatTools({ facilityId: "fac-1", userId: "u1" })
  const exec = (tools.getRebateTotals as unknown as {
    execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<FacilityAiRebateTotals>
  }).execute
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(REF)
  try {
    return await exec({ window }, { toolCallId: "t", messages: [] })
  } finally {
    vi.useRealTimers()
  }
}

async function totals(): Promise<BothWindows> {
  const r = await windowed(null)
  if (!r.yearToDate || !r.lifetime) throw new Error("expected both windows")
  return { ...r, yearToDate: r.yearToDate, lifetime: r.lifetime }
}

describe("getRebateTotals equals the dashboard KPI", () => {
  it("returns the dashboard's YTD and lifetime earned, cash received and capital split", async () => {
    const kpi = await loadDashboardKPISummary("fac-1", REF)
    const ai = await totals()

    expect(ai.yearToDate.earned).toBe(kpi.totalRebatesEarnedYTD)
    expect(ai.lifetime.earned).toBe(kpi.totalRebatesEarnedLifetime)
    expect(ai.yearToDate.cashReceived).toBe(kpi.totalRebatesCollectedYTD)
    expect(ai.lifetime.cashReceived).toBe(kpi.totalRebatesCollectedLifetime)
    expect(ai.yearToDate.earnedSplit).toEqual(kpi.rebateSplit.earnedYTD)
    expect(ai.lifetime.earnedSplit).toEqual(kpi.rebateSplit.earnedLifetime)
    expect(ai.yearToDate.collectedOnEarned).toBe(kpi.rebateSplit.collectedOfEarnedYTD.total)
    expect(ai.lifetime.collectedOnEarned).toBe(kpi.rebateSplit.collectedOfEarnedLifetime.total)
  })

  it("reads the same rebate rows as the dashboard", async () => {
    await loadDashboardKPISummary("fac-1", REF)
    await totals()
    const all = rebateFindMany.mock.calls.map((c) => c[0] as { where?: unknown })
    const calls = all.filter((c) => !isLedgerQuery(c?.where))
    const ledger = all.filter((c) => isLedgerQuery(c?.where))
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
    expect(ledger).toHaveLength(2)
    expect(ledger[1]).toEqual(ledger[0])
    expect(ledger[0]).toMatchObject({
      where: { contract: { OR: [{ id: { in: ["c-tie-in"] } }, { tieInCapitalContractId: { in: ["c-tie-in"] } }] } },
    })
  })

  it("sums earned rows whose pay period ended, nets the true-up, and leaves the open period out", async () => {
    const ai = await totals()
    expect(ai.yearToDate.earned).toBeCloseTo(513_379.92, 2)
    expect(ai.yearToDate.earnedSplit.capitalPaydown).toBeCloseTo(14_501.53, 2)
    expect(ai.yearToDate.earnedSplit.cash).toBeCloseTo(498_878.39, 2)
    expect(ai.lifetime.earned).toBeCloseTo(1_776_321.66, 2)
    expect(ai.yearToDate.outstanding).toBeCloseTo(ai.yearToDate.earned - ai.yearToDate.collectedOnEarned, 6)
    expect(ai.lifetime.outstanding).toBeCloseTo(ai.lifetime.earned - ai.lifetime.collectedOnEarned, 6)
    expect(ai.lifetime.outstanding).toBeCloseTo(919_491.36 - 9_438.37, 2)
  })

  it("lists contracts with their ids, ranked by YTD earned", async () => {
    const ai = await totals()
    expect(ai.contracts.map((c) => c.contractId)).toEqual(["c-usage", "c-tie-in", "c-arthrex"])
    expect(ai.contracts[0]).toMatchObject({
      contractName: "Smith & Nephew Rebate Agreement",
      vendor: "SMITH & NEPHEW INC",
      earnedLifetime: 919_491.36,
      outstandingLifetime: 919_491.36,
    })
    expect(ai.contracts[2]!.outstandingLifetime).toBeCloseTo(-9_438.37, 2)
    const nameQuery = vi.mocked(prisma.contract.findMany).mock.calls.find(
      (c) => (c[0] as { select?: { name?: boolean } } | undefined)?.select?.name,
    )![0] as { where: { AND: unknown[] } }
    expect(nameQuery.where.AND[0]).toEqual({
      OR: [{ facilityId: "fac-1" }, { contractFacilities: { some: { facilityId: "fac-1" } } }],
    })
  })

  it("returns only the window asked for, with the same figures", async () => {
    const both = await totals()
    const ytd = await windowed("ytd")
    const lifetime = await windowed("lifetime")
    expect(ytd.window).toBe("ytd")
    expect(ytd.lifetime).toBeUndefined()
    expect(ytd.yearToDate).toEqual(both.yearToDate)
    expect(lifetime.window).toBe("lifetime")
    expect(lifetime.yearToDate).toBeUndefined()
    expect(lifetime.lifetime).toEqual(both.lifetime)
    expect(both.window).toBe("both")
    expect(lifetime.contracts.map((c) => c.contractId)).toEqual(["c-usage", "c-tie-in", "c-arthrex"].sort(
      (a, b) =>
        both.contracts.find((c) => c.contractId === b)!.earnedLifetime -
        both.contracts.find((c) => c.contractId === a)!.earnedLifetime,
    ))
  })
})
