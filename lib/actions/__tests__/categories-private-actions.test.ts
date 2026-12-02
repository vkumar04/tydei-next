import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FakeTables } from "@/lib/categories/__tests__/fake-category-db"

const state = vi.hoisted(() => ({
  tables: null as FakeTables | null,
  principal: null as null | { role: "facility" | "vendor" | "admin"; facility: { id: string } | null },
  canMutate: true,
  isAdmin: false,
}))

vi.mock("@/lib/db", async () => {
  const { createFakeCategoryDb } = await import("@/lib/categories/__tests__/fake-category-db")
  const proxy = new Proxy(
    {},
    {
      get: (_t, key: string) => {
        const db = createFakeCategoryDb(state.tables!)
        return (db as Record<string, unknown>)[key]
      },
    },
  )
  return { prisma: proxy }
})

vi.mock("@/lib/actions/auth", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "u-1" } })),
  requireFacility: vi.fn(async () => {
    if (state.principal?.role !== "facility" || !state.principal.facility) {
      throw new Error("Access denied")
    }
    return { user: { id: "u-1" }, facility: state.principal.facility }
  }),
  requireAdmin: vi.fn(async () => {
    if (!state.isAdmin) throw new Error("Access denied")
    return { user: { id: "admin-1" } }
  }),
}))
vi.mock("@/lib/actions/auth-permissions", () => ({
  requireCanMutate: vi.fn(async () => {
    if (!state.canMutate) throw new Error("Your access level is read-only.")
  }),
}))
vi.mock("@/lib/auth/principal", () => ({ getPrincipal: vi.fn(async () => state.principal) }))
vi.mock("@/lib/categories/resolve", () => ({
  categoryMappingScopeWhere: vi.fn(),
  loadConfirmedCategoryMap: vi.fn(async () => new Map()),
  removeInverseCategoryMapping: vi.fn(),
  upsertConfirmedCategoryMapping: vi.fn(),
}))
vi.mock("@/lib/contracts/mapped-category-universe", () => ({ mappedCategoryUniverse: vi.fn() }))
vi.mock("next/cache", () => import("@/tests/setup/next-cache-mock"))

import {
  createCategory,
  deleteCategory,
  getCategories,
  getCategoryTree,
  updateCategory,
} from "@/lib/actions/categories"
import {
  adminCreateCategory,
  adminListCategories,
  mergeCategoryIntoGlobal,
  promoteCategoryToGlobal,
} from "@/lib/actions/admin/categories"
import { seedTables } from "@/lib/categories/__tests__/fake-category-db"

const facilityA = { role: "facility" as const, facility: { id: "fac-a" } }

beforeEach(() => {
  state.tables = seedTables()
  state.principal = facilityA
  state.canMutate = true
  state.isAdmin = false
  vi.spyOn(console, "error").mockImplementation(() => {})
})

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort()

describe("getCategories", () => {
  it("a facility sees its own private rows plus globals, flagged", async () => {
    const rows = await getCategories()
    expect(ids(rows)).toEqual(["a-spine", "a-wound", "g-ortho", "g-spine"])
    expect(rows.find((r) => r.id === "a-wound")?.isGlobal).toBe(false)
    expect(rows.find((r) => r.id === "g-ortho")?.isGlobal).toBe(true)
  })

  it("a vendor sees only global categories", async () => {
    state.principal = { role: "vendor", facility: null }
    expect(ids(await getCategories({ includeSuperseded: true }))).toEqual(["g-ortho", "g-spine"])
  })

  it("never returns another facility's private row", async () => {
    state.principal = { role: "facility", facility: { id: "fac-b" } }
    const rows = await getCategories()
    expect(ids(rows)).toEqual(["b-secret", "g-ortho", "g-spine"])
    state.principal = facilityA
    expect(ids(await getCategories())).not.toContain("b-secret")
  })
})

describe("getCategoryTree", () => {
  it("only includes rows visible to the caller", async () => {
    const roots = await getCategoryTree()
    expect(ids(roots)).toEqual(["a-spine", "a-wound", "g-ortho", "g-spine"])
  })
})

describe("createCategory", () => {
  it("creates a facility-private row and reports it through SafeResult", async () => {
    const res = await createCategory({ name: "Cardiac" })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data).toMatchObject({ name: "Cardiac", isGlobal: false, existed: false })
    expect(state.tables!.productCategory.find((r) => r.id === res.data.id)?.facilityId).toBe("fac-a")
  })

  it("returns the existing visible row on a canonical duplicate", async () => {
    const res = await createCategory({ name: "orthopedic" })
    expect(res).toMatchObject({ ok: true, data: { id: "g-ortho", existed: true } })
  })

  it("returns a readable error for invalid input", async () => {
    const res = await createCategory({ name: "" })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.error).toMatch(/Category name is required/)
  })

  it("blocks the read-only access tier", async () => {
    state.canMutate = false
    const before = state.tables!.productCategory.length
    const res = await createCategory({ name: "Cardiac" })
    expect(res).toMatchObject({ ok: false, error: "Your access level is read-only." })
    expect(state.tables!.productCategory.length).toBe(before)
  })

  it("rejects vendors", async () => {
    state.principal = { role: "vendor", facility: null }
    expect((await createCategory({ name: "Cardiac" })).ok).toBe(false)
  })
})

describe("updateCategory / deleteCategory (facility Categories tab)", () => {
  it("a facility user can update its own private category", async () => {
    const res = await updateCategory("a-wound", { name: "Wound Management" })
    expect(res).toMatchObject({ ok: true, data: { name: "Wound Management" } })
  })

  it("a facility user cannot update a shared category", async () => {
    const res = await updateCategory("g-spine", { name: "Hacked" })
    expect(res.ok).toBe(false)
    expect(state.tables!.productCategory.find((r) => r.id === "g-spine")?.name).toBe("Spine")
  })

  it("a facility user cannot touch another facility's category", async () => {
    expect((await updateCategory("b-secret", { name: "x" })).ok).toBe(false)
    expect((await deleteCategory("b-secret")).ok).toBe(false)
    expect(state.tables!.productCategory.find((r) => r.id === "b-secret")).toBeDefined()
  })

  it("deleting a category in use is blocked with a clear message", async () => {
    const res = await deleteCategory("a-wound")
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.error).toMatch(/is used by 1 contract/)
  })

  it("deletes an unused own category", async () => {
    expect(await deleteCategory("a-spine")).toEqual({ ok: true, data: { id: "a-spine" } })
    expect(state.tables!.productCategory.find((r) => r.id === "a-spine")).toBeUndefined()
  })

  it("read-only users cannot delete", async () => {
    state.canMutate = false
    expect((await deleteCategory("a-spine")).ok).toBe(false)
    expect(state.tables!.productCategory.find((r) => r.id === "a-spine")).toBeDefined()
  })
})

describe("admin category actions", () => {
  it("are rejected for non-admins", async () => {
    await expect(adminListCategories()).rejects.toThrow(/Access denied/)
    expect((await adminCreateCategory({ name: "X" })).ok).toBe(false)
    expect((await promoteCategoryToGlobal("a-wound")).ok).toBe(false)
    expect((await mergeCategoryIntoGlobal("a-spine", "g-spine")).ok).toBe(false)
    expect(state.tables!.productCategory.find((r) => r.id === "a-wound")?.facilityId).toBe("fac-a")
  })

  it("an admin creates global categories", async () => {
    state.isAdmin = true
    const res = await adminCreateCategory({ name: "Cardiac" })
    expect(res).toMatchObject({ ok: true, data: { isGlobal: true } })
  })

  it("promote fails on a clash and names the global to merge into", async () => {
    state.isAdmin = true
    const res = await promoteCategoryToGlobal("a-spine")
    expect(res).toMatchObject({ ok: false, code: "GLOBAL_EXISTS:g-spine" })
    if (res.ok) return
    expect(res.error).toMatch(/Merge "Spine" into it/)
  })

  it("promote then merge leaves one shared row and repointed contracts", async () => {
    state.isAdmin = true
    expect(await promoteCategoryToGlobal("a-wound")).toMatchObject({ ok: true, data: { isGlobal: true } })
    const merged = await mergeCategoryIntoGlobal("b-secret", "a-wound")
    expect(merged).toMatchObject({ ok: true, data: { contractsRepointed: 1 } })
    expect(state.tables!.contract.find((c) => c.id === "c-b")?.productCategoryId).toBe("a-wound")
    expect(state.tables!.productCategory.find((r) => r.id === "b-secret")).toBeUndefined()
  })
})
