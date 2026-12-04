import { describe, it, expect, vi, beforeEach } from "vitest"

import {
  facilityScopeClause,
  contractsOwnedByFacilities,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"

describe("facilityScopeClause('all') — never unbounded", () => {
  it("bounds to the accessible set when one is supplied", () => {
    const ids = ["fac-home", "fac-sibling", "fac-third"]
    expect(facilityScopeClause("all", "fac-home", ids)).toEqual(
      contractsOwnedByFacilities(ids),
    )
  })

  it("fails CLOSED to the caller's own facility when the set is omitted", () => {
    const where = facilityScopeClause("all", "fac-home")
    expect(where).toEqual(contractsOwnedByFacility("fac-home"))
    expect(Object.keys(where)).not.toHaveLength(0)
    expect(JSON.stringify(where)).toContain("fac-home")
  })

  it("treats an EMPTY set as 'reaches nothing', not as 'omitted'", () => {
    expect(facilityScopeClause("all", "fac-home", [])).toEqual(
      contractsOwnedByFacilities([]),
    )
    expect(JSON.stringify(facilityScopeClause("all", "fac-home", []))).not.toContain(
      "fac-home",
    )
  })

  it("leaves 'this' and 'shared' untouched by the accessible set", () => {
    const ids = ["fac-home", "fac-sibling"]
    expect(facilityScopeClause("this", "fac-home", ids)).toEqual(
      facilityScopeClause("this", "fac-home"),
    )
    expect(facilityScopeClause("shared", "fac-home", ids)).toEqual(
      facilityScopeClause("shared", "fac-home"),
    )
  })
})

const {
  findManyMock,
  countMock,
  groupByMock,
  aggregateMock,
  rebateAggregateMock,
  cogGroupByMock,
  cogAggregateMock,
  periodGroupByMock,
  callerFacilityIdsMock,
} = vi.hoisted(() => ({
  findManyMock: vi.fn().mockResolvedValue([]),
  countMock: vi.fn().mockResolvedValue(0),
  groupByMock: vi.fn().mockResolvedValue([{ status: "active", _count: 0 }]),
  aggregateMock: vi
    .fn()
    .mockResolvedValue({ _sum: { totalValue: 0, annualValue: 0 } }),
  rebateAggregateMock: vi.fn().mockResolvedValue({ _sum: { rebateEarned: 0 } }),
  cogGroupByMock: vi.fn().mockResolvedValue([]),
  cogAggregateMock: vi.fn().mockResolvedValue({ _sum: { extendedPrice: 0 } }),
  periodGroupByMock: vi.fn().mockResolvedValue([]),
  callerFacilityIdsMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contract: {
      findMany: findManyMock,
      count: countMock,
      groupBy: groupByMock,
      aggregate: aggregateMock,
    },
    rebate: { aggregate: rebateAggregateMock },
    cOGRecord: { groupBy: cogGroupByMock, aggregate: cogAggregateMock },
    contractPeriod: { groupBy: periodGroupByMock },
  },
}))

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-home", healthSystemId: "hs-1", organizationId: "org-1" },
    user: { id: "u-caller" },
  }),
}))

vi.mock("@/lib/actions/facility-assignment", () => ({
  getCallerFacilityIds: callerFacilityIdsMock,
}))

import { getContracts } from "@/lib/actions/contracts/list"
import { getContractStats } from "@/lib/actions/contracts/stats"

const HS_UNIVERSE = ["fac-home", "fac-sibling", "fac-third"]

const SIBLING_ROW = {
  id: "ctr-sibling",
  name: "Stryker Surgical Navigation",
  vendorId: "ven-stryker",
  additionalVendorIds: [] as string[],
  facilityId: "fac-sibling",
  vendor: { id: "ven-stryker", name: "Stryker" },
  productCategory: null,
  facility: { id: "fac-sibling", name: "Lighthouse Community Hospital" },
  rebates: [] as unknown[],
  terms: [] as unknown[],
}

beforeEach(() => {
  vi.clearAllMocks()
  findManyMock.mockResolvedValue([])
  countMock.mockResolvedValue(0)
  groupByMock.mockResolvedValue([{ status: "active", _count: 0 }])
  aggregateMock.mockResolvedValue({ _sum: { totalValue: 0, annualValue: 0 } })
  rebateAggregateMock.mockResolvedValue({ _sum: { rebateEarned: 0 } })
  cogGroupByMock.mockResolvedValue([])
  cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 0 } })
  periodGroupByMock.mockResolvedValue([])
  callerFacilityIdsMock.mockResolvedValue(HS_UNIVERSE)
})

describe("getContracts — scope 'all' is bounded to the accessible set", () => {
  it("resolves 'all' through getCallerFacilityIds and bounds the list query", async () => {
    await getContracts({ facilityScope: "all" })

    expect(callerFacilityIdsMock).toHaveBeenCalledTimes(1)
    const where = findManyMock.mock.calls[0][0].where
    expect(JSON.stringify(where)).toContain(
      JSON.stringify(contractsOwnedByFacilities(HS_UNIVERSE)),
    )
  })

  it("counts over the SAME bounded where the rows came from", async () => {
    await getContracts({ facilityScope: "all" })
    expect(JSON.stringify(countMock.mock.calls[0][0].where)).toBe(
      JSON.stringify(findManyMock.mock.calls[0][0].where),
    )
  })

  it("NARROWS: a scoped caller reaching only their home facility sees only it", async () => {
    callerFacilityIdsMock.mockResolvedValue(["fac-home"])
    await getContracts({ facilityScope: "all" })

    const where = JSON.stringify(findManyMock.mock.calls[0][0].where)
    expect(where).toContain("fac-home")
    expect(where).not.toContain("fac-sibling")
    expect(where).not.toContain("fac-third")
  })

  it("does NOT widen: an enterprise caller keeps every facility in their health system", async () => {
    await getContracts({ facilityScope: "all" })
    const where = JSON.stringify(findManyMock.mock.calls[0][0].where)
    for (const id of HS_UNIVERSE) expect(where).toContain(id)
  })

  it("never issues an unbounded where under 'all'", async () => {
    await getContracts({ facilityScope: "all" })
    const conditions = findManyMock.mock.calls[0][0].where.AND as Array<
      Record<string, unknown>
    >
    for (const clause of conditions) {
      expect(Object.keys(clause).length).toBeGreaterThan(0)
    }
  })

  it("does not resolve the accessible set for 'this' or 'shared'", async () => {
    await getContracts({})
    await getContracts({ facilityScope: "shared" })
    expect(callerFacilityIdsMock).not.toHaveBeenCalled()
  })
})

describe("getContractStats — scope 'all' is bounded to the accessible set", () => {
  it("bounds every hero number to the accessible set", async () => {
    await getContractStats({ facilityScope: "all" })

    expect(callerFacilityIdsMock).toHaveBeenCalledTimes(1)
    const bounded = JSON.stringify(contractsOwnedByFacilities(HS_UNIVERSE))
    for (const mock of [findManyMock, aggregateMock]) {
      expect(JSON.stringify(mock.mock.calls[0][0].where)).toContain(bounded)
    }
  })

  it("the hero and the list describe the same contract universe", async () => {
    await getContractStats({ facilityScope: "all" })
    await getContracts({ facilityScope: "all" })

    const statsWhere = JSON.stringify(findManyMock.mock.calls[0][0].where)
    const listConditions = findManyMock.mock.calls[1][0].where.AND as Array<
      Record<string, unknown>
    >
    expect(JSON.stringify(listConditions[0])).toBe(statsWhere)
  })

  it("bounds the rebate ledger to the SAME facility set the counts used", async () => {
    await getContractStats({ facilityScope: "all" })
    const rebateWhere = rebateAggregateMock.mock.calls[0][0].where

    expect(JSON.stringify(rebateWhere.contract)).toBe(
      JSON.stringify(findManyMock.mock.calls[0][0].where),
    )
    expect(rebateWhere.facilityId).toEqual({ in: HS_UNIVERSE })
  })

  it("keeps the ledger pinned to the single facility under 'this' and 'shared'", async () => {
    await getContractStats({})
    expect(rebateAggregateMock.mock.calls[0][0].where.facilityId).toBe("fac-home")

    vi.clearAllMocks()
    callerFacilityIdsMock.mockResolvedValue(HS_UNIVERSE)
    groupByMock.mockResolvedValue([{ status: "active", _count: 0 }])
    aggregateMock.mockResolvedValue({ _sum: { totalValue: 0, annualValue: 0 } })
    rebateAggregateMock.mockResolvedValue({ _sum: { rebateEarned: 0 } })

    await getContractStats({ facilityScope: "shared" })
    expect(rebateAggregateMock.mock.calls[0][0].where.facilityId).toBe("fac-home")
    expect(callerFacilityIdsMock).not.toHaveBeenCalled()
  })

  it("the ledger's facility bound is never absent, whatever the scope", async () => {
    for (const facilityScope of ["this", "all", "shared"] as const) {
      vi.clearAllMocks()
      callerFacilityIdsMock.mockResolvedValue(HS_UNIVERSE)
      groupByMock.mockResolvedValue([{ status: "active", _count: 0 }])
      aggregateMock.mockResolvedValue({ _sum: { totalValue: 0, annualValue: 0 } })
      rebateAggregateMock.mockResolvedValue({ _sum: { rebateEarned: 0 } })

      await getContractStats({ facilityScope })
      const { facilityId } = rebateAggregateMock.mock.calls[0][0].where
      expect(facilityId).toBeDefined()
      expect(JSON.stringify(facilityId)).toContain("fac-home")
    }
  })

  it("a scoped caller's 'all' hero collapses to their own facility", async () => {
    callerFacilityIdsMock.mockResolvedValue(["fac-home"])
    await getContractStats({ facilityScope: "all" })

    const where = JSON.stringify(findManyMock.mock.calls[0][0].where)
    expect(where).toContain("fac-home")
    expect(where).not.toContain("fac-sibling")
    expect(rebateAggregateMock.mock.calls[0][0].where.facilityId).toEqual({
      in: ["fac-home"],
    })
  })
})

type CogGroupByArgs = { by: string[]; where: { facilityId: unknown } }

const cogCalls = (): CogGroupByArgs[] =>
  cogGroupByMock.mock.calls.map((c) => c[0] as CogGroupByArgs)

const vendorTierCalls = (): Array<{ where: { facilityId: unknown; vendorId?: unknown } }> =>
  cogAggregateMock.mock.calls.map(
    (c) => c[0] as { where: { facilityId: unknown; vendorId?: unknown } },
  )

const spendCalls = (): Array<{ where: { facilityId: unknown } }> => [
  ...cogCalls().filter((c) => c.by.includes("contractId") || c.by.includes("vendorId")),
  ...vendorTierCalls(),
]

const universeCalls = (): CogGroupByArgs[] =>
  cogCalls().filter((c) => c.by.length === 1 && c.by[0] === "category")

const SHARED_ROW = {
  ...SIBLING_ROW,
  id: "ctr-shared",
  contractFacilities: [{ facilityId: "fac-home" }],
}

describe("getContracts — the SPEND column reads each contract's participating facilities", () => {
  it("reads a sibling-owned contract's COG at that facility only under 'all'", async () => {
    findManyMock.mockResolvedValue([SIBLING_ROW])
    await getContracts({ facilityScope: "all" })

    const calls = spendCalls()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.where.facilityId).toBe("fac-sibling")
    }
  })

  it("reads a shared contract across every participating facility under every scope, never beyond", async () => {
    for (const facilityScope of ["this", "all", "shared"] as const) {
      vi.clearAllMocks()
      callerFacilityIdsMock.mockResolvedValue(HS_UNIVERSE)
      findManyMock.mockResolvedValue([SHARED_ROW])
      countMock.mockResolvedValue(1)
      cogGroupByMock.mockResolvedValue([])
      cogAggregateMock.mockResolvedValue({ _sum: { extendedPrice: 0 } })
      periodGroupByMock.mockResolvedValue([])
      await getContracts({ facilityScope })
      const calls = spendCalls()
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) {
        expect(call.where.facilityId).toEqual({ in: ["fac-sibling", "fac-home"] })
        expect(JSON.stringify(call.where.facilityId)).not.toContain("fac-third")
      }
    }
  })

  it("does not render the home facility's dollars on a sibling's contract", async () => {
    findManyMock.mockResolvedValue([SIBLING_ROW])
    cogGroupByMock.mockImplementation(async (args: CogGroupByArgs) => {
      const scope = JSON.stringify(args.where.facilityId)
      if (args.by.includes("contractId")) {
        return scope.includes("fac-sibling")
          ? [{ contractId: "ctr-sibling", _sum: { extendedPrice: 504200 } }]
          : []
      }
      if (args.by.includes("vendorId")) {
        return [{ vendorId: "ven-stryker", _sum: { extendedPrice: 2148700 } }]
      }
      return []
    })

    const { contracts } = await getContracts({ facilityScope: "all" })
    expect(contracts).toHaveLength(1)
    expect(contracts[0].currentSpend).toBe(504200)
  })

  it("reads the vendor tier and its category universe only at each contract's participating facilities", async () => {
    findManyMock.mockResolvedValue([
      SIBLING_ROW,
      { ...SIBLING_ROW, id: "ctr-second" },
      SHARED_ROW,
    ])
    await getContracts({ facilityScope: "all" })

    expect(cogCalls().some((c) => c.by.includes("vendorId"))).toBe(false)
    expect(universeCalls().map((c) => c.where.facilityId)).toEqual([
      "fac-sibling",
      { in: ["fac-sibling", "fac-home"] },
    ])
    const tiers = vendorTierCalls()
    expect(tiers).toHaveLength(3)
    for (const call of tiers) {
      expect(call.where.vendorId).toEqual({ in: ["ven-stryker"] })
      expect(JSON.stringify(call.where.facilityId)).not.toContain("fac-third")
    }
  })

  it("reads no category universe and no vendor tier when every contract has matched spend", async () => {
    findManyMock.mockResolvedValue([SIBLING_ROW, SHARED_ROW])
    cogGroupByMock.mockImplementation(async (args: CogGroupByArgs) =>
      args.by.includes("contractId")
        ? [
            { contractId: "ctr-sibling", _sum: { extendedPrice: 100 } },
            { contractId: "ctr-shared", _sum: { extendedPrice: 200 } },
          ]
        : [],
    )
    await getContracts({ facilityScope: "all" })

    expect(universeCalls()).toEqual([])
    expect(cogAggregateMock).not.toHaveBeenCalled()
  })

  it("shows the sibling's vendor spend in scope when it has no matched spend, never the home facility's", async () => {
    findManyMock.mockResolvedValue([SIBLING_ROW])
    cogAggregateMock.mockImplementation(async (args: { where: { facilityId: unknown } }) => ({
      _sum: { extendedPrice: args.where.facilityId === "fac-sibling" ? 31_000 : 2_148_700 },
    }))

    const { contracts } = await getContracts({ facilityScope: "all" })
    expect(contracts[0].currentSpend).toBe(31_000)
  })
})
