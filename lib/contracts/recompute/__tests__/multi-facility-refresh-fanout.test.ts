import { describe, it, expect, vi, beforeEach } from "vitest"

type Contract = {
  id: string
  contractType: string
  facilityId: string | null
  contractFacilities: { facilityId: string }[]
}

const h = vi.hoisted(() => ({
  contracts: [] as Contract[],
  refresh: vi.fn(),
  accrual: vi.fn(),
  shortfall: vi.fn(),
  invalidateFacilities: vi.fn(),
  requireFacility: vi.fn(),
}))

function facilitiesOf(cond: unknown): string[] | null {
  if (!cond || typeof cond !== "object") return null
  const or = (cond as { OR?: { facilityId?: unknown }[] }).OR
  if (!or) return null
  const f = or[0]?.facilityId
  if (typeof f === "string") return [f]
  if (f && typeof f === "object" && "in" in f) return (f as { in: string[] }).in
  return null
}

function owned(c: Contract, ids: string[]): boolean {
  return (
    (c.facilityId !== null && ids.includes(c.facilityId)) ||
    c.contractFacilities.some((cf) => ids.includes(cf.facilityId))
  )
}

function matches(c: Contract, where: Record<string, unknown>): boolean {
  if (Array.isArray(where.OR) && !facilitiesOf(where)) {
    return (where.OR as Record<string, unknown>[]).some((w) => matches(c, w))
  }
  const own = facilitiesOf(where)
  if (own && !owned(c, own)) return false
  for (const part of (where.AND as Record<string, unknown>[] | undefined) ?? []) {
    const ids = facilitiesOf(part)
    if (ids && !owned(c, ids)) return false
  }
  const idCond = where.id as { in?: string[] } | undefined
  if (idCond?.in && !idCond.in.includes(c.id)) return false
  return true
}

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        h.contracts.filter((c) => matches(c, where)),
      ),
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({ requireFacility: h.requireFacility }))
vi.mock("@/lib/contracts/refresh-contract-metrics", () => ({
  refreshContractMetricsWithFacility: h.refresh,
}))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: h.accrual,
}))
vi.mock("@/lib/contracts/recompute/tie-in-shortfall-engine", () => ({
  recomputeTieInShortfallLedgerWithFacility: h.shortfall,
}))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateFacilitiesAnalytics: h.invalidateFacilities,
}))

import { recomputeAccrualsAfterCogChange } from "@/lib/contracts/recompute/after-cog-change"

beforeEach(() => {
  vi.clearAllMocks()
  h.requireFacility.mockRejectedValue(new Error("not a facility session"))
  h.refresh.mockImplementation(async (contractId: string, facilityId: string) => {
    const c = h.contracts.find((x) => x.id === contractId)
    if (!c || !owned(c, [facilityId])) throw new Error("not found")
    return { contractId, changed: false }
  })
  h.accrual.mockResolvedValue({ deleted: 0, inserted: 0, sumEarned: 0 })
  h.contracts = [
    { id: "c-a", contractType: "usage", facilityId: "f-a", contractFacilities: [] },
    { id: "c-b", contractType: "usage", facilityId: "f-b", contractFacilities: [] },
    {
      id: "c-shared",
      contractType: "usage",
      facilityId: "f-a",
      contractFacilities: [{ facilityId: "f-b" }, { facilityId: "f-c" }],
    },
  ]
})

describe("multi-facility recompute fan-out", () => {
  it("refreshes a facility-B-only contract under facility B without consulting the session", async () => {
    const report = await recomputeAccrualsAfterCogChange(["f-a", "f-b"], ["v-1"])
    expect(report.failures).toEqual([])
    expect(h.refresh).toHaveBeenCalledWith("c-b", "f-b")
    expect(h.requireFacility).not.toHaveBeenCalled()
  })

  it("refreshes a contract shared by several facilities exactly once", async () => {
    await recomputeAccrualsAfterCogChange(["f-a", "f-b"], ["v-1"])
    const sharedCalls = h.refresh.mock.calls.filter(([id]) => id === "c-shared")
    expect(sharedCalls).toHaveLength(1)
    expect(h.refresh).toHaveBeenCalledTimes(3)
    expect(h.accrual).toHaveBeenCalledTimes(3)
  })

  it("invalidates analytics for every participating facility of the recomputed contracts", async () => {
    const report = await recomputeAccrualsAfterCogChange("f-a", ["v-1"])
    expect(report.affectedFacilityIds.sort()).toEqual(["f-a", "f-b", "f-c"])
    expect(h.invalidateFacilities).toHaveBeenCalledWith(report.affectedFacilityIds)
  })

  it("works from a vendor-side auto-activation where no facility session exists", async () => {
    const report = await recomputeAccrualsAfterCogChange("f-b", ["v-1"], {
      includeContractIds: ["c-b"],
    })
    expect(report.failures).toEqual([])
    expect(report.recomputedContractIds.sort()).toEqual(["c-b", "c-shared"])
  })
})
