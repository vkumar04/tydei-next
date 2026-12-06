import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  aggregate: vi.fn(),
  count: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    vendorCogRecord: {
      aggregate: mocks.aggregate,
      count: mocks.count,
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
    },
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireVendor: vi.fn(async () => ({
    user: { id: "u-1" },
    vendor: { id: "v-1" },
  })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn() }))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  callerVendorDivisionIds: vi.fn(async () => undefined),
}))
vi.mock("@/lib/cog/vendor-cog-recompute", () => ({
  recomputeVendorCogPerDivision: vi.fn(),
}))

import { getVendorCogStats } from "@/lib/actions/vendor-cog"

describe("getVendorCogStats matched count", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.aggregate.mockResolvedValue({ _count: { _all: 5 }, _sum: { extendedPrice: 100 } })
    mocks.count.mockResolvedValue(3)
    mocks.findMany.mockResolvedValue([])
    mocks.findFirst.mockResolvedValue(null)
  })

  it("counts on_contract and price_variance rows by match status, not isOnContract", async () => {
    const stats = await getVendorCogStats()
    expect(stats.onContractCount).toBe(3)
    const where = mocks.count.mock.calls[0][0].where
    expect(where.matchStatus).toEqual({ in: ["on_contract", "price_variance"] })
    expect(where).not.toHaveProperty("isOnContract")
  })
})
