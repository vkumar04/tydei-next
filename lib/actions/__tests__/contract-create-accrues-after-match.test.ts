import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => {
  const state = { matched: false, accrualSawMatched: [] as boolean[] }
  const contract = {
    create: vi.fn(async () => ({ id: "c-new", vendorId: "v-1", facilityId: "fac-1" })),
    findFirst: vi.fn(async () => null),
    findMany: vi.fn(async (_args: { where: unknown }) => [{ id: "c-new", contractType: "usage" }]),
  }
  const prisma: Record<string, unknown> = {
    contract,
    contractTerm: { create: vi.fn(async () => ({ id: "t-1" })) },
    contractTier: { createMany: vi.fn(async () => ({ count: 1 })) },
    contractTermProduct: { createMany: vi.fn(async () => ({ count: 0 })) },
    contractFacility: { createMany: vi.fn(async () => ({ count: 0 })) },
    contractProductCategory: { createMany: vi.fn(async () => ({ count: 0 })) },
  }
  prisma.$transaction = async (fn: (tx: typeof prisma) => unknown) => fn(prisma)
  const recomputeMatch = vi.fn(async () => {
    state.matched = true
  })
  const recomputeAccrual = vi.fn(async (contractId: string, facilityId: string) => {
    state.accrualSawMatched.push(state.matched)
    return { contractId, facilityId }
  })
  return { state, prisma, contract, recomputeMatch, recomputeAccrual }
})

vi.mock("@/lib/db", () => ({ prisma: h.prisma }))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({
    facility: { id: "fac-1", healthSystemId: null },
    user: { id: "u-1" },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => undefined),
}))
vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesInHealthSystem: vi.fn(async () => undefined),
  assertFacilitiesLinkableByCaller: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }))
vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: h.recomputeMatch,
}))
vi.mock("@/lib/contracts/recompute/accrual-engine", () => ({
  recomputeAccrualForContractWithFacility: h.recomputeAccrual,
}))
vi.mock("@/lib/contracts/refresh-metrics-for-vendor", () => ({
  refreshContractMetricsForVendor: vi.fn(async () => undefined),
  recomputeShortfallLedgersForContracts: vi.fn(async () => undefined),
}))
vi.mock("@/lib/case-costing/recompute-supply", () => ({
  recomputeCaseSupplyContractStatus: vi.fn(async () => undefined),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { createContract } from "@/lib/actions/contracts/create"

beforeEach(() => {
  h.state.matched = false
  h.state.accrualSawMatched = []
  vi.clearAllMocks()
})

describe("createContract over existing COG", () => {
  it("accrues on the first run because matching runs before the accrual", async () => {
    await createContract({
      name: "Over existing COG",
      vendorId: "v-1",
      categoryIds: [],
      contractType: "usage",
      status: "active",
      effectiveDate: "2025-01-01",
      expirationDate: "2025-12-31",
      autoRenewal: false,
      terminationNoticeDays: 30,
      totalValue: 1000,
      annualValue: 1000,
      performancePeriod: "annual",
      rebatePayPeriod: "quarterly",
      isMultiFacility: false,
      facilityIds: [],
      terms: [
        {
          termName: "Spend",
          termType: "spend_rebate",
          baselineType: "spend_based",
          evaluationPeriod: "annual",
          paymentTiming: "quarterly",
          appliesTo: "all_products",
          rebateMethod: "cumulative",
          effectiveStart: "2025-01-01",
          effectiveEnd: "2025-12-31",
          tiers: [
            { tierNumber: 1, spendMin: 0, rebateType: "percent_of_spend", rebateValue: 0.03 },
          ],
        },
      ],
    })

    expect(h.recomputeMatch).toHaveBeenCalledWith(h.prisma, {
      vendorId: "v-1",
      facilityId: "fac-1",
    })
    expect(h.recomputeAccrual).toHaveBeenCalledWith("c-new", "fac-1")
    expect(h.state.accrualSawMatched).toEqual([true])
    expect(h.recomputeMatch.mock.invocationCallOrder[0]).toBeLessThan(
      h.recomputeAccrual.mock.invocationCallOrder[0],
    )
    const where = h.contract.findMany.mock.calls[0]?.[0] as
      | { where: { OR: Array<{ id?: { in: string[] } }> } }
      | undefined
    expect(where?.where.OR.some((c) => c.id?.in.includes("c-new"))).toBe(true)
  })
})
