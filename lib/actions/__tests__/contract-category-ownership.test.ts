import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FakeTables } from "@/lib/categories/__tests__/fake-category-db"

const state = vi.hoisted(() => ({
  tables: null as FakeTables | null,
  existing: null as null | Record<string, unknown>,
  reachedTx: 0,
}))

vi.mock("@/lib/db", async () => {
  const { createFakeCategoryDb } = await import("@/lib/categories/__tests__/fake-category-db")
  const prisma = new Proxy(
    {},
    {
      get: (_t, key: string) => {
        if (key === "$transaction") {
          return async () => {
            state.reachedTx++
            throw new Error("reached-transaction")
          }
        }
        if (key === "productCategory") return createFakeCategoryDb(state.tables!).productCategory
        if (key === "contract") {
          return {
            findFirst: async () => null,
            findUniqueOrThrow: async () => state.existing,
          }
        }
        return undefined
      },
    },
  )
  return { prisma }
})

vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-a" }, user: { id: "u-1" } })),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({ requireCanMutate: vi.fn(async () => undefined) }))
vi.mock("@/lib/contracts/health-system-facilities", () => ({
  assertFacilitiesLinkableByCaller: vi.fn(async () => undefined),
}))
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))
vi.mock("@/lib/actions/analytics/_cache", () => ({
  invalidateContractAnalytics: vi.fn(),
  invalidateFacilityAnalytics: vi.fn(),
  invalidateFacilitiesAnalytics: vi.fn(),
  invalidateVendorAnalytics: vi.fn(),
}))
vi.mock("@/lib/cog/recompute", () => ({ recomputeMatchStatusesForVendor: vi.fn() }))
vi.mock("@/lib/case-costing/recompute-supply", () => ({ recomputeCaseSupplyContractStatus: vi.fn() }))

import { createContractSafe } from "@/lib/actions/contracts/create"
import { updateContractSafe } from "@/lib/actions/contracts/update"
import { seedTables } from "@/lib/categories/__tests__/fake-category-db"

const baseCreate = {
  name: "New contract",
  vendorId: "v-1",
  categoryIds: [] as string[],
  contractType: "usage" as const,
  status: "active" as const,
  effectiveDate: "2026-01-01",
  expirationDate: "2027-01-01",
  autoRenewal: false,
  terminationNoticeDays: 90,
  totalValue: 0,
  annualValue: 0,
  performancePeriod: "annual" as const,
  rebatePayPeriod: "annual" as const,
  isMultiFacility: false,
  facilityIds: [] as string[],
}

beforeEach(() => {
  state.tables = seedTables()
  state.reachedTx = 0
  state.existing = {
    id: "c-b",
    status: "active",
    expirationDate: new Date("2027-12-31"),
    facilityId: "fac-b",
    productCategoryId: "b-secret",
    contractFacilities: [{ facilityId: "fac-a" }],
    contractCategories: [{ productCategoryId: "b-secret" }],
    additionalVendorIds: [],
  }
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("createContract category ownership", () => {
  it("accepts a global and the caller's own private category", async () => {
    const res = await createContractSafe({
      ...baseCreate,
      productCategoryId: "a-wound",
      categoryIds: ["a-wound", "g-spine"],
    })
    expect(res.ok).toBe(false)
    expect(state.reachedTx).toBe(1)
  })

  it("rejects another facility's private category before any write", async () => {
    const res = await createContractSafe({
      ...baseCreate,
      productCategoryId: "b-secret",
      categoryIds: ["b-secret"],
    })
    expect(res).toMatchObject({ ok: false })
    if (res.ok) return
    expect(res.error).toMatch(/isn't available for this contract/)
    expect(state.reachedTx).toBe(0)
  })

  it("rejects a foreign id smuggled only into categoryIds", async () => {
    const res = await createContractSafe({ ...baseCreate, categoryIds: ["g-spine", "b-secret"] })
    expect(res.ok).toBe(false)
    expect(state.reachedTx).toBe(0)
  })
})

describe("updateContract category ownership (multi-facility contract owned by fac-b, caller fac-a participates)", () => {
  it("saving without changing the owner's private category keeps it", async () => {
    await updateContractSafe("c-b", { name: "Renamed", categoryIds: ["b-secret"], productCategoryId: "b-secret" })
    expect(state.reachedTx).toBe(1)
  })

  it("adding a global category alongside the existing one is allowed", async () => {
    await updateContractSafe("c-b", { categoryIds: ["b-secret", "g-spine"] })
    expect(state.reachedTx).toBe(1)
  })

  it("the participant cannot attach its own private category to the owner's contract", async () => {
    const res = await updateContractSafe("c-b", { categoryIds: ["b-secret", "a-wound"] })
    expect(res).toMatchObject({ ok: false })
    expect(state.reachedTx).toBe(0)
  })

  it("a single-facility owner can switch to its own private category", async () => {
    state.existing = {
      ...state.existing,
      id: "c-a",
      facilityId: "fac-a",
      productCategoryId: null,
      contractFacilities: [],
      contractCategories: [],
    }
    await updateContractSafe("c-a", { productCategoryId: "a-wound" })
    expect(state.reachedTx).toBe(1)
  })

  it("an owner cannot switch to another facility's private category", async () => {
    state.existing = {
      ...state.existing,
      id: "c-a",
      facilityId: "fac-a",
      productCategoryId: null,
      contractFacilities: [],
      contractCategories: [],
    }
    const res = await updateContractSafe("c-a", { productCategoryId: "b-secret" })
    expect(res).toMatchObject({ ok: false })
    expect(state.reachedTx).toBe(0)
  })
})
