import { describe, it, expect, vi, beforeEach } from "vitest"

const { divisionFindMany } = vi.hoisted(() => ({ divisionFindMany: vi.fn() }))

vi.mock("@/lib/db", () => ({
  prisma: { vendorDivision: { findMany: divisionFindMany } },
}))

import {
  divisionCategoryKeySet,
  categoryInDivisionScope,
} from "@/lib/divisions/category-scope"

beforeEach(() => {
  vi.clearAllMocks()
  divisionFindMany.mockResolvedValue([])
})

describe("divisionCategoryKeySet", () => {
  it("undefined divisionIds → null (enterprise, unrestricted)", async () => {
    expect(await divisionCategoryKeySet(undefined)).toBeNull()
    expect(divisionFindMany).not.toHaveBeenCalled()
  })

  it("empty divisionIds → empty Set (sees nothing)", async () => {
    const keys = await divisionCategoryKeySet([])
    expect(keys).toBeInstanceOf(Set)
    expect(keys!.size).toBe(0)
    expect(divisionFindMany).not.toHaveBeenCalled()
  })

  it("restricted caller whose divisions have NO categories → empty set, never the whole vendor", async () => {
    divisionFindMany.mockResolvedValueOnce([{ categories: [] }, { categories: ["  "] }])
    const keys = await divisionCategoryKeySet(["d-1", "d-2"])
    expect(keys).not.toBeNull()
    expect(keys!.size).toBe(0)
    expect(categoryInDivisionScope("Joint Replacement", keys)).toBe(false)
    expect(categoryInDivisionScope(null, keys)).toBe(false)
  })

  it("divisions with categories → canonical key set", async () => {
    divisionFindMany.mockResolvedValueOnce([
      { categories: ["Joint Replacement"] },
      { categories: ["Sports Medicine", "Trauma"] },
    ])
    const keys = await divisionCategoryKeySet(["d-1", "d-2"])
    expect(keys).not.toBeNull()
    expect(categoryInDivisionScope("joint replacements", keys)).toBe(true)
    expect(categoryInDivisionScope("Trauma", keys)).toBe(true)
    expect(categoryInDivisionScope("Cardiology", keys)).toBe(false)
  })
})

describe("categoryInDivisionScope", () => {
  it("null keys → everything in scope", () => {
    expect(categoryInDivisionScope("Anything", null)).toBe(true)
    expect(categoryInDivisionScope(null, null)).toBe(true)
  })

  it("restricted → uncategorized rows are OUT of scope", () => {
    const keys = new Set(["trauma"])
    expect(categoryInDivisionScope(null, keys)).toBe(false)
    expect(categoryInDivisionScope("", keys)).toBe(false)
  })

  it("empty Set (no divisions) matches nothing", () => {
    expect(categoryInDivisionScope("Trauma", new Set())).toBe(false)
  })
})
