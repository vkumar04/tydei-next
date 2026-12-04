import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  findUniqueOrThrowMock,
  deleteMock,
  updateManyMock,
  lockMock,
  facilityRematchMock,
  vendorRematchMock,
  accrualMock,
  order,
} = vi.hoisted(() => ({
  lockMock: vi.fn(),
  findUniqueOrThrowMock: vi.fn(),
  deleteMock: vi.fn(),
  updateManyMock: vi.fn(),
  facilityRematchMock: vi.fn(),
  vendorRematchMock: vi.fn(),
  accrualMock: vi.fn(),
  order: [] as string[],
}))

vi.mock("@/lib/db", () => {
  const prisma: Record<string, unknown> = {
    contract: {
      findUniqueOrThrow: findUniqueOrThrowMock,
      delete: deleteMock,
      updateManyAndReturn: updateManyMock,
      findMany: vi.fn(async () => {
        order.push("find-linked")
        return [{ id: "tie-2" }, { id: "tie-1" }]
      }),
    },
    $executeRaw: lockMock,
  }
  prisma.$transaction = async (fn: (tx: typeof prisma) => Promise<unknown>) => {
    order.push("tx-begin")
    const out = await fn(prisma)
    order.push("tx-commit")
    return out
  }
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn().mockResolvedValue({
    facility: { id: "fac-A" },
    user: { id: "u-1" },
  }),
}))

vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn().mockResolvedValue(undefined),
  invalidateFacilitiesAnalytics: vi.fn().mockResolvedValue(undefined),
  invalidateVendorAnalytics: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/cog/recompute", () => ({
  recomputeMatchStatusesForVendor: (...args: unknown[]) => facilityRematchMock(...args),
}))

vi.mock("@/lib/cog/vendor-cog-recompute", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cog/vendor-cog-recompute")>()
  return {
    ...actual,
    rematchVendorCogForVendors: (...args: unknown[]) => vendorRematchMock(...args),
  }
})

vi.mock("@/lib/contracts/recompute/after-cog-change", () => ({
  recomputeAccrualsAfterCogChange: (...args: unknown[]) => accrualMock(...args),
  accrualRecomputeWarnings: (report: { failures: { step: string; reason: string }[] }) =>
    report.failures,
}))

vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import { deleteContract } from "@/lib/actions/contracts/delete"
import { invalidateContractAnalytics, invalidateVendorAnalytics } from "@/lib/actions/analytics/_cache"
import { logAudit } from "@/lib/audit"

beforeEach(() => {
  vi.clearAllMocks()
  order.length = 0
  findUniqueOrThrowMock.mockResolvedValue({
    id: "c-1",
    vendorId: "v-stryker",
    additionalVendorIds: ["v-mako", "v-stryker"],
    facilityId: "fac-A",
    contractFacilities: [{ facilityId: "fac-B" }],
  })
  lockMock.mockImplementation(async () => {
    order.push("lock")
    return 1
  })
  updateManyMock.mockImplementation(async () => {
    order.push("unlink")
    return [{ id: "tie-1" }, { id: "tie-2" }]
  })
  deleteMock.mockImplementation(async () => {
    order.push("delete")
    return { id: "c-1" }
  })
  facilityRematchMock.mockImplementation(async () => {
    order.push("facility-rematch")
    return {}
  })
  vendorRematchMock.mockImplementation(async () => {
    order.push("vendor-rematch")
    return []
  })
  accrualMock.mockImplementation(async () => {
    order.push("accruals")
    return { recomputedContractIds: [], affectedFacilityIds: [], failures: [] }
  })
})

describe("deleteContract re-matches vendor COG", () => {
  it("re-matches the vendor COG of every vendor on the contract, after the delete", async () => {
    const result = await deleteContract("c-1")

    expect(vendorRematchMock).toHaveBeenCalledTimes(1)
    const [vendorIds, context] = vendorRematchMock.mock.calls[0] as [
      string[],
      { action: string; contractId: string },
    ]
    expect([...vendorIds].sort()).toEqual(["v-mako", "v-stryker"])
    expect(context).toEqual({ action: "deleteContract", contractId: "c-1" })
    expect(order.indexOf("delete")).toBeLessThan(order.indexOf("vendor-rematch"))
    expect(order.indexOf("vendor-rematch")).toBeLessThan(order.indexOf("accruals"))
    expect(result.recomputeFailures).toEqual([])
  })

  it("re-matches facility COG for each vendor at each participating facility", async () => {
    await deleteContract("c-1")

    const pairs = facilityRematchMock.mock.calls.map((call) => {
      const arg = call[1] as { vendorId: string; facilityId: string }
      return `${arg.vendorId}|${arg.facilityId}`
    })
    expect(new Set(pairs)).toEqual(
      new Set([
        "v-stryker|fac-A",
        "v-stryker|fac-B",
        "v-mako|fac-A",
        "v-mako|fac-B",
      ]),
    )
    expect(pairs).toHaveLength(4)
    expect(
      vi.mocked(invalidateVendorAnalytics).mock.calls.map((c) => c[0]).sort(),
    ).toEqual(["v-mako", "v-stryker"])
  })

  it("returns a vendor COG re-match failure beside the accrual failures", async () => {
    vendorRematchMock.mockResolvedValue([
      { step: "vendor-cog-rematch (vendor v-mako)", reason: "statement timeout" },
    ])
    accrualMock.mockResolvedValue({
      recomputedContractIds: [],
      affectedFacilityIds: [],
      failures: [{ step: "accrual (c-2)", reason: "boom" }],
    })

    const result = await deleteContract("c-1")

    expect(result.recomputeFailures).toEqual([
      { step: "vendor-cog-rematch (vendor v-mako)", reason: "statement timeout" },
      { step: "accrual (c-2)", reason: "boom" },
    ])
  })
})

describe("deleteContract clears tie-in links to the deleted contract", () => {
  it("nulls tieInCapitalContractId on every linked contract in the delete's transaction", async () => {
    await deleteContract("c-1")
    expect(updateManyMock).toHaveBeenCalledWith({
      where: { tieInCapitalContractId: "c-1" },
      data: { tieInCapitalContractId: null },
      select: { id: true },
    })
    expect(order.slice(0, 8)).toEqual([
      "tx-begin",
      "find-linked",
      "lock",
      "lock",
      "lock",
      "unlink",
      "delete",
      "tx-commit",
    ])
    for (const call of lockMock.mock.calls) {
      expect((call[0] as TemplateStringsArray).join("?")).toMatch(/FOR UPDATE/)
    }
    expect(lockMock.mock.calls.map((c) => c[1])).toEqual(["c-1", "tie-1", "tie-2"])
    expect(vi.mocked(logAudit).mock.calls[0]![0]).toMatchObject({
      action: "contract.deleted",
      metadata: { tieInLinksCleared: 2, tieInLinksClearedContractIds: ["tie-1", "tie-2"] },
    })
  })

  it("invalidates the analytics of every contract it unlinked", async () => {
    await deleteContract("c-1")
    const invalidated = vi.mocked(invalidateContractAnalytics).mock.calls.map((c) => c[0])
    expect(invalidated).toEqual(expect.arrayContaining(["c-1", "tie-1", "tie-2"]))
  })

  it("writes no tie-in metadata when nothing was linked", async () => {
    updateManyMock.mockResolvedValueOnce([])
    await deleteContract("c-1")
    expect(vi.mocked(logAudit).mock.calls[0]![0]).not.toHaveProperty("metadata")
    expect(vi.mocked(invalidateContractAnalytics).mock.calls.map((c) => c[0])).toEqual(["c-1"])
  })
})
