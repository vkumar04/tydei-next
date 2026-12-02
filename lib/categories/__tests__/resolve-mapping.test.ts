import { describe, it, expect, vi, beforeEach } from "vitest"

type Rule = { facilityId: string | null; cogCategory: string; contractCategory: string | null }

const rules: Rule[] = []
const categoryMappingFindMany = vi.fn()
const productCategoryFindMany = vi.fn()

function matchesScope(where: unknown, r: Rule): boolean {
  const w = where as {
    facilityId?: string | null
    OR?: Array<{ facilityId: string | null | { in: string[] } }>
  }
  const clauses = w.OR ?? ("facilityId" in w ? [{ facilityId: w.facilityId ?? null }] : [])
  if (clauses.length === 0) return true
  return clauses.some((c) => {
    const f = c.facilityId
    if (f !== null && typeof f === "object") return r.facilityId !== null && f.in.includes(r.facilityId)
    return r.facilityId === f
  })
}

vi.mock("@/lib/db", () => ({
  prisma: {
    categoryMapping: {
      findMany: (a: { where: unknown }) => {
        categoryMappingFindMany(a)
        return Promise.resolve(rules.filter((r) => r.contractCategory && matchesScope(a.where, r)))
      },
    },
    productCategory: {
      findMany: (a: unknown) => productCategoryFindMany(a),
    },
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  rules.length = 0
  rules.push({ facilityId: null, cogCategory: "JOINT", contractCategory: "Ortho-Joints" })
  productCategoryFindMany.mockResolvedValue([
    { id: "1", name: "Ortho-Joints", facilityId: null },
    { id: "2", name: "Spine", facilityId: null },
  ])
})

describe("category resolver — confirmed mapping Pass 0", () => {
  it("resolveCategoryName maps a variant to its canonical category", async () => {
    const { resolveCategoryName } = await import("@/lib/categories/resolve")
    expect(await resolveCategoryName("JOINT", { facilityId: "fac-a" })).toBe("Ortho-Joints")
    expect(categoryMappingFindMany).toHaveBeenCalledWith({
      where: {
        isConfirmed: true,
        contractCategory: { not: null },
        OR: [{ facilityId: null }, { facilityId: "fac-a" }],
      },
      select: { facilityId: true, cogCategory: true, contractCategory: true },
    })
  })

  it("is case/whitespace-insensitive on the mapped name", async () => {
    const { resolveCategoryName } = await import("@/lib/categories/resolve")
    expect(await resolveCategoryName("  joint ", { facilityId: "fac-a" })).toBe("Ortho-Joints")
  })

  it("falls back to the ProductCategory match when no mapping applies", async () => {
    const { resolveCategoryName } = await import("@/lib/categories/resolve")
    expect(await resolveCategoryName("Spine", { facilityId: "fac-a" })).toBe("Spine")
  })

  it("bulk: maps mapped names, resolves the rest normally", async () => {
    const { resolveCategoryNamesBulk } = await import("@/lib/categories/resolve")
    const m = await resolveCategoryNamesBulk(["JOINT", "Spine", "joint"], { facilityId: "fac-a" })
    expect(m.get("joint")).toBe("Ortho-Joints")
    expect(m.get("spine")).toBe("Spine")
  })

  it("global-only scope reads only admin-wide rules", async () => {
    const { loadConfirmedCategoryMap } = await import("@/lib/categories/resolve")
    rules.push({ facilityId: "fac-a", cogCategory: "Hip", contractCategory: "Ortho-Joints" })
    const map = await loadConfirmedCategoryMap(null)
    expect(categoryMappingFindMany.mock.calls[0]?.[0]).toMatchObject({ where: { facilityId: null } })
    expect([...map.keys()]).toEqual(["joint"])
  })
})

describe("category resolver — facility scoping", () => {
  it("facility A's mapping never affects facility B's resolution", async () => {
    rules.push({ facilityId: "fac-a", cogCategory: "Spine", contractCategory: "Ortho-Joints" })
    const { resolveCategoryNamesBulk } = await import("@/lib/categories/resolve")
    const a = await resolveCategoryNamesBulk(["Spine"], { facilityId: "fac-a" })
    const b = await resolveCategoryNamesBulk(["Spine"], { facilityId: "fac-b" })
    expect(a.get("spine")).toBe("Ortho-Joints")
    expect(b.get("spine")).toBe("Spine")
  })

  it("a facility override beats the global rule for the same source", async () => {
    rules.push({ facilityId: "fac-a", cogCategory: "joint", contractCategory: "Spine" })
    const { loadConfirmedCategoryMap } = await import("@/lib/categories/resolve")
    expect((await loadConfirmedCategoryMap("fac-a")).get("joint")).toBe("Spine")
    expect((await loadConfirmedCategoryMap("fac-b")).get("joint")).toBe("Ortho-Joints")
  })

  it("a facility rule shadows the inverse global rule so no swap cycle forms", async () => {
    rules.push({ facilityId: "fac-a", cogCategory: "Ortho-Joints", contractCategory: "JOINT" })
    const { loadConfirmedCategoryMap } = await import("@/lib/categories/resolve")
    const map = await loadConfirmedCategoryMap("fac-a")
    expect(map.get("ortho-joints")).toBe("JOINT")
    expect(map.has("joint")).toBe(false)
  })

  it("multi-facility loader applies each facility's own overrides", async () => {
    rules.push({ facilityId: "fac-a", cogCategory: "Spine", contractCategory: "Ortho-Joints" })
    const { loadConfirmedCategoryMapsForFacilities, applyFacilityCategoryMaps } = await import(
      "@/lib/categories/resolve"
    )
    const maps = await loadConfirmedCategoryMapsForFacilities(["fac-a", "fac-b"])
    const rows = applyFacilityCategoryMaps(
      [
        { facilityId: "fac-a", category: "Spine", contractId: null },
        { facilityId: "fac-b", category: "Spine", contractId: null },
        { facilityId: "fac-b", category: "JOINT", contractId: null },
        { facilityId: "fac-b", category: null, contractId: "c1" },
      ],
      new Map([["c1", "joint"]]),
      maps,
    )
    expect(rows.map((r) => r.category)).toEqual(["Ortho-Joints", "Spine", "Ortho-Joints", "Ortho-Joints"])
  })
})
