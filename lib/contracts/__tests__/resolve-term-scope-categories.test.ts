import { beforeEach, describe, expect, it, vi } from "vitest"

const { findManyMock } = vi.hoisted(() => ({ findManyMock: vi.fn() }))

vi.mock("@/lib/db", () => ({ prisma: { productCategory: { findMany: findManyMock } } }))

import { resolveTermScopeCategories } from "@/lib/contracts/resolve-category-names"
import { CategoryNotAssignableError } from "@/lib/categories/category-scope"

const OWNER_PRIVATE = "cmxownerprivate000000000001"
const OTHER_PRIVATE = "cmxotherfacility00000000002"

beforeEach(() => {
  findManyMock.mockReset()
})

describe("resolveTermScopeCategories", () => {
  it("resolves categories visible to the owning facility to their names", async () => {
    findManyMock.mockResolvedValue([{ id: OWNER_PRIVATE, name: "Spine" }])
    await expect(resolveTermScopeCategories([OWNER_PRIVATE], "fac-a")).resolves.toEqual(["Spine"])
  })

  it("rejects another facility's private category instead of storing its id as a scope", async () => {
    findManyMock.mockResolvedValue([{ id: OWNER_PRIVATE, name: "Spine" }])
    await expect(
      resolveTermScopeCategories([OWNER_PRIVATE, OTHER_PRIVATE], "fac-a"),
    ).rejects.toBeInstanceOf(CategoryNotAssignableError)
  })

  it("rejects when nothing resolves and the values are category ids", async () => {
    findManyMock.mockResolvedValue([])
    await expect(resolveTermScopeCategories([OTHER_PRIVATE], "fac-a")).rejects.toBeInstanceOf(
      CategoryNotAssignableError,
    )
  })

  it("keeps legacy category names that were never ids", async () => {
    findManyMock.mockResolvedValue([])
    await expect(resolveTermScopeCategories(["Joint Replacement"], "fac-a")).resolves.toEqual([
      "Joint Replacement",
    ])
  })
})
