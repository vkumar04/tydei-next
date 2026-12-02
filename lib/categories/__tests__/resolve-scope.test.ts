import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FakeTables } from "./fake-category-db"

const state = vi.hoisted(() => ({ tables: null as FakeTables | null }))

vi.mock("@/lib/db", async () => {
  const { createFakeCategoryDb } = await import("./fake-category-db")
  return {
    prisma: new Proxy(
      {},
      {
        get: (_t, key: string) => {
          if (key === "categoryMapping") return { findMany: async () => [] }
          if (key === "productCategory") return createFakeCategoryDb(state.tables!).productCategory
          return undefined
        },
      },
    ),
  }
})

import { resolveCategoryName, resolveCategoryNamesBulk } from "@/lib/categories/resolve"
import { seedTables } from "./fake-category-db"

beforeEach(() => {
  state.tables = seedTables()
  state.tables.productCategory.find((r) => r.id === "a-spine")!.name = "SPINE"
})

describe("category name resolution is facility-scoped", () => {
  it("prefers the caller's private row over a global one", async () => {
    expect(await resolveCategoryName("spine", { facilityId: "fac-a" })).toBe("SPINE")
  })

  it("uses the global row when the caller has no private match", async () => {
    expect(await resolveCategoryName("spine", { facilityId: "fac-b" })).toBe("Spine")
  })

  it("never matches another facility's private row", async () => {
    expect(await resolveCategoryName("project falcon implants", { facilityId: "fac-a" })).toBeNull()
    expect(await resolveCategoryName("wound care", { facilityId: null })).toBeNull()
  })

  it("bulk resolution applies the same order and isolation", async () => {
    const map = await resolveCategoryNamesBulk(
      ["Spine", "Wound Care", "Project Falcon Implants", "Orthopedics"],
      { facilityId: "fac-a" },
    )
    expect(map.get("spine")).toBe("SPINE")
    expect(map.get("wound care")).toBe("Wound Care")
    expect(map.get("orthopedics")).toBe("Orthopedics")
    expect(map.has("project falcon implants")).toBe(false)
  })
})
