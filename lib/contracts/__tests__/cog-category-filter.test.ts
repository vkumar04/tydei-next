import { describe, it, expect } from "vitest"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
  expandCategoriesToCogVariants,
} from "@/lib/contracts/cog-category-filter"

describe("buildCategoryWhereClause", () => {
  it("all-products scope returns empty fragment (no filter applied)", () => {
    expect(
      buildCategoryWhereClause({ appliesTo: "all_products", categories: [] }),
    ).toEqual({})
    expect(
      buildCategoryWhereClause({
        appliesTo: "all_products",
        categories: ["Spine"],
      }),
    ).toEqual({})
  })

  it("specific-category with 1 category emits `category in [name]`", () => {
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: ["Extremities & Trauma"],
      }),
    ).toEqual({ category: { in: ["Extremities & Trauma"] } })
  })

  it("specific-category with 3 categories emits `in [...]` (order-stable, de-duped)", () => {
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: ["Spine", "Joint Replacement", "Arthroscopy", "Spine"],
      }),
    ).toEqual({
      category: { in: ["Spine", "Joint Replacement", "Arthroscopy"] },
    })
  })

  it("null / undefined categories return empty fragment", () => {
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: null,
      }),
    ).toEqual({})
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: undefined,
      }),
    ).toEqual({})
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: [],
      }),
    ).toEqual({})
  })

  it("accepts `productScope` as an alias for `appliesTo`", () => {
    expect(
      buildCategoryWhereClause({
        productScope: "specific_category",
        categories: ["Spine"],
      }),
    ).toEqual({ category: { in: ["Spine"] } })
  })
})

describe("buildUnionCategoryWhereClause", () => {
  it("returns empty fragment when ANY term is all_products", () => {
    expect(
      buildUnionCategoryWhereClause([
        { appliesTo: "all_products" },
        {
          appliesTo: "specific_category",
          categories: ["Spine"],
        },
      ]),
    ).toEqual({})
  })

  it("unions categories across specific-category terms", () => {
    expect(
      buildUnionCategoryWhereClause([
        {
          appliesTo: "specific_category",
          categories: ["Spine"],
        },
        {
          appliesTo: "specific_category",
          categories: ["Arthroscopy", "Spine"],
        },
      ]),
    ).toEqual({ category: { in: ["Spine", "Arthroscopy"] } })
  })

  it("empty terms list returns empty fragment", () => {
    expect(buildUnionCategoryWhereClause([])).toEqual({})
  })
})

describe("expandCategoriesToCogVariants", () => {
  const universe = [
    "Joint Replacement",
    "Joint replacement",
    "JOINT REPLACEMENT",
    "Replacement Joint",
    "Joint-Replacement",
    "Spine",
    "Arthroscopy",
  ]

  it("expands a selected category to every casing / order / separator variant", () => {
    const out = expandCategoriesToCogVariants(["Joint Replacement"], universe)
    expect(out).toContain("Joint Replacement")
    expect(out).toContain("Joint replacement")
    expect(out).toContain("JOINT REPLACEMENT")
    expect(out).toContain("Replacement Joint")
    expect(out).toContain("Joint-Replacement")
    expect(out).not.toContain("Spine")
    expect(out).not.toContain("Arthroscopy")
  })

  it("always keeps the selected name even if not in the universe", () => {
    expect(expandCategoriesToCogVariants(["Brand New Cat"], universe)).toContain(
      "Brand New Cat",
    )
  })

  it("empty universe ⇒ selected unchanged (raw behavior, backward compatible)", () => {
    expect(expandCategoriesToCogVariants(["Spine", "Spine"], [])).toEqual([
      "Spine",
    ])
  })
})

describe("buildCategoryWhereClause — canonical universe expansion", () => {
  const universe = ["Joint Replacement", "joint replacement", "Spine"]

  it("without a universe returns the raw selected list (backward compatible)", () => {
    expect(
      buildCategoryWhereClause({
        appliesTo: "specific_category",
        categories: ["Joint Replacement"],
      }),
    ).toEqual({ category: { in: ["Joint Replacement"] } })
  })

  it("with a universe expands the IN list to drifted COG variants", () => {
    const out = buildCategoryWhereClause(
      { appliesTo: "specific_category", categories: ["Joint Replacement"] },
      universe,
    )
    expect(out.category?.in).toEqual(
      expect.arrayContaining(["Joint Replacement", "joint replacement"]),
    )
    expect(out.category?.in).not.toContain("Spine")
  })

  it("union builder expands too", () => {
    const out = buildUnionCategoryWhereClause(
      [{ appliesTo: "specific_category", categories: ["Joint Replacement"] }],
      universe,
    )
    expect(out.category?.in).toEqual(
      expect.arrayContaining(["Joint Replacement", "joint replacement"]),
    )
  })
})
