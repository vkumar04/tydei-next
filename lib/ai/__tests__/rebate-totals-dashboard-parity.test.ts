import { describe, it, expect, vi, beforeEach } from "vitest"

type RebateRow = {
  contractId: string
  payPeriodEnd: Date | null
  rebateEarned: number
  collectionDate: Date | null
  rebateCollected: number
  contract: {
    contractType: string
    tieInCapitalContractId: string | null
    vendorId: string
    facilityId: string | null
  }
}

const state = vi.hoisted(() => ({ rebates: [] as unknown[] }))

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
      findMany: vi.fn(async () => state.rebates),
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
const usage = { contractType: "usage", tieInCapitalContractId: null, vendorId: "v-sn", facilityId: "fac-1" }
const tieIn = { contractType: "tie_in", tieInCapitalContractId: null, vendorId: "v-stryker", facilityId: "fac-1" }
const arthrex = { contractType: "usage", tieInCapitalContractId: null, vendorId: "v-arthrex", facilityId: "fac-1" }

function rows(): RebateRow[] {
  return [
    { contractId: "c-usage", payPeriodEnd: new Date("2026-05-31T00:00:00Z"), rebateEarned: 498_878.39, collectionDate: null, rebateCollected: 0, contract: usage },
    { contractId: "c-usage", payPeriodEnd: new Date("2025-05-31T00:00:00Z"), rebateEarned: 420_612.97, collectionDate: null, rebateCollected: 0, contract: usage },
    { contractId: "c-tie-in", payPeriodEnd: new Date("2026-03-31T00:00:00Z"), rebateEarned: 14_501.53, collectionDate: new Date("2026-04-15T00:00:00Z"), rebateCollected: 14_501.53, contract: tieIn },
    { contractId: "c-tie-in", payPeriodEnd: new Date("2024-12-31T00:00:00Z"), rebateEarned: 564_359.14, collectionDate: new Date("2025-02-01T00:00:00Z"), rebateCollected: 564_359.14, contract: tieIn },
    { contractId: "c-arthrex", payPeriodEnd: new Date("2025-12-31T00:00:00Z"), rebateEarned: 287_408, collectionDate: new Date("2026-02-01T00:00:00Z"), rebateCollected: 287_408, contract: arthrex },
    { contractId: "c-arthrex", payPeriodEnd: new Date("2025-12-31T00:00:00Z"), rebateEarned: -9_438.37, collectionDate: null, rebateCollected: 0, contract: arthrex },
    { contractId: "c-arthrex", payPeriodEnd: new Date("2026-12-31T00:00:00Z"), rebateEarned: 40_000, collectionDate: new Date("2026-11-01T00:00:00Z"), rebateCollected: 5_000, contract: arthrex },
  ]
}

const rebateFindMany = vi.mocked(prisma.rebate.findMany)

beforeEach(() => {
  vi.clearAllMocks()
  state.rebates = rows()
})

async function totals(): Promise<FacilityAiRebateTotals> {
  const tools = buildFacilityChatTools({ facilityId: "fac-1", userId: "u1" })
  const exec = (tools.getRebateTotals as unknown as {
    execute: (a: Record<string, unknown>, o: Record<string, unknown>) => Promise<FacilityAiRebateTotals>
  }).execute
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(REF)
  try {
    return await exec({}, { toolCallId: "t", messages: [] })
  } finally {
    vi.useRealTimers()
  }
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
    const calls = rebateFindMany.mock.calls.map((c) => c[0])
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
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
      outstanding: 919_491.36,
    })
    expect(ai.contracts[2]!.outstanding).toBeCloseTo(-9_438.37, 2)
    const nameQuery = vi.mocked(prisma.contract.findMany).mock.calls.find(
      (c) => (c[0] as { select?: { name?: boolean } } | undefined)?.select?.name,
    )![0] as { where: { AND: unknown[] } }
    expect(nameQuery.where.AND[0]).toEqual({
      OR: [{ facilityId: "fac-1" }, { contractFacilities: { some: { facilityId: "fac-1" } } }],
    })
  })
})
