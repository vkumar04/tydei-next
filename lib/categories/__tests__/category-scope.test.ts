import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import {
  CategoryNotAssignableError,
  assertCategoryIdsAssignable,
  assertNoPrivateCategoryIds,
  categoryVisibleWhere,
  findCanonicalMatch,
  findVisibleCategoryByName,
  preferOwnCategories,
} from "@/lib/categories/category-scope"
import { createFakeCategoryDb, seedTables } from "./fake-category-db"
import type { prisma } from "@/lib/db"

type Client = typeof prisma

function db() {
  const fake = createFakeCategoryDb(seedTables())
  return fake as unknown as Client
}

describe("categoryVisibleWhere", () => {
  it("a facility sees its own rows plus globals", () => {
    expect(categoryVisibleWhere("fac-a")).toEqual({
      OR: [{ facilityId: "fac-a" }, { facilityId: null }],
    })
  })

  it("no facility (vendor / admin picker) sees only globals", () => {
    expect(categoryVisibleWhere(null)).toEqual({ facilityId: null })
  })
})

describe("preferOwnCategories", () => {
  const rows = [
    { id: "g", facilityId: null },
    { id: "b", facilityId: "fac-b" },
    { id: "a", facilityId: "fac-a" },
  ]

  it("puts the caller's rows first, then globals, and drops other facilities' rows", () => {
    expect(preferOwnCategories(rows, "fac-a").map((r) => r.id)).toEqual(["a", "g"])
  })

  it("keeps only globals without a facility", () => {
    expect(preferOwnCategories(rows, null).map((r) => r.id)).toEqual(["g"])
  })
})

describe("findCanonicalMatch", () => {
  const rows = [
    { id: "g", name: "Spinal Implants", facilityId: null },
    { id: "a", name: "implant spinal", facilityId: "fac-a" },
    { id: "b", name: "Falcon", facilityId: "fac-b" },
  ]

  it("matches canonically and prefers the caller's own row over a global", () => {
    expect(findCanonicalMatch(rows, "fac-a", "Spinal  Implant")?.id).toBe("a")
  })

  it("falls back to the global row for another facility", () => {
    expect(findCanonicalMatch(rows, "fac-c", "spinal implants")?.id).toBe("g")
  })

  it("never matches another facility's private row", () => {
    expect(findCanonicalMatch(rows, "fac-a", "Falcon")).toBeNull()
  })
})

describe("findVisibleCategoryByName", () => {
  it("prefers the caller's private row over a global with the same name", async () => {
    expect((await findVisibleCategoryByName(db(), "fac-a", " spine "))?.id).toBe("a-spine")
  })

  it("resolves to the global row when the caller has no private one", async () => {
    expect((await findVisibleCategoryByName(db(), "fac-b", "Spine"))?.id).toBe("g-spine")
  })

  it("never resolves another facility's private row", async () => {
    expect(await findVisibleCategoryByName(db(), "fac-a", "Project Falcon Implants")).toBeNull()
    expect(await findVisibleCategoryByName(db(), null, "Wound Care")).toBeNull()
  })

  it("treats LIKE metacharacters literally", async () => {
    expect(await findVisibleCategoryByName(db(), "fac-a", "%")).toBeNull()
  })
})

describe("assertCategoryIdsAssignable", () => {
  it("accepts globals and the owning facility's private rows", async () => {
    await expect(
      assertCategoryIdsAssignable(db(), ["g-spine", "a-wound", null, undefined], "fac-a"),
    ).resolves.toBeUndefined()
  })

  it("rejects another facility's private row", async () => {
    await expect(assertCategoryIdsAssignable(db(), ["b-secret"], "fac-a")).rejects.toBeInstanceOf(
      CategoryNotAssignableError,
    )
  })

  it("rejects ids that do not exist", async () => {
    await expect(assertCategoryIdsAssignable(db(), ["nope"], "fac-a")).rejects.toThrow(
      /isn't available for this contract/,
    )
  })

  it("lets an already-linked category through unchanged (multi-facility participant edit)", async () => {
    await expect(
      assertCategoryIdsAssignable(db(), ["b-secret", "g-spine"], "fac-a", ["b-secret"]),
    ).resolves.toBeUndefined()
  })

  it("still validates a newly added id alongside an already-linked one", async () => {
    await expect(
      assertCategoryIdsAssignable(db(), ["b-secret", "a-wound"], "fac-c", ["b-secret"]),
    ).rejects.toBeInstanceOf(CategoryNotAssignableError)
  })
})

describe("assertNoPrivateCategoryIds (vendor submissions)", () => {
  it("accepts globals and unknown strings (legacy names)", async () => {
    await expect(
      assertNoPrivateCategoryIds(db(), ["g-spine", "Ortho-Extremity"]),
    ).resolves.toBeUndefined()
  })

  it("rejects any facility-private id", async () => {
    await expect(assertNoPrivateCategoryIds(db(), ["g-spine", "a-wound"])).rejects.toBeInstanceOf(
      CategoryNotAssignableError,
    )
  })
})
