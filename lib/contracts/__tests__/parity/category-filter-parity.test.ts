import { describe, it, expect } from "vitest"
import {
  buildCategoryWhereClause,
  buildUnionCategoryWhereClause,
  type CategoryScopedTermLike,
} from "@/lib/contracts/cog-category-filter"

const CATEGORY_SCOPED_TERM: CategoryScopedTermLike = {
  appliesTo: "specific_category",
  categories: ["Cat A"],
}

const ALL_PRODUCTS_TERM: CategoryScopedTermLike = {
  appliesTo: "all_products",
  categories: [],
}

describe("parity: category-filter helper sanity", () => {
  it("specific_category term produces `{ category: { in } }`", () => {
    expect(buildCategoryWhereClause(CATEGORY_SCOPED_TERM)).toEqual({
      category: { in: ["Cat A"] },
    })
  })

  it("all_products term produces `{}` (no DB narrowing)", () => {
    expect(buildCategoryWhereClause(ALL_PRODUCTS_TERM)).toEqual({})
  })

  it("union helper widens to ALL categories across specific_category terms", () => {
    const union = buildUnionCategoryWhereClause([
      { appliesTo: "specific_category", categories: ["Cat A"] },
      { appliesTo: "specific_category", categories: ["Cat B", "Cat A"] },
    ])
    expect(union.category?.in).toEqual(
      expect.arrayContaining(["Cat A", "Cat B"]),
    )
  })

  it("union helper collapses to `{}` when ANY term is all_products", () => {
    const union = buildUnionCategoryWhereClause([
      { appliesTo: "specific_category", categories: ["Cat A"] },
      { appliesTo: "all_products", categories: [] },
    ])
    expect(union).toEqual({})
  })
})

describe("parity: cross-surface category-filter wiring catalog", () => {
  it("every W1.U-A read surface imports buildCategoryWhereClause / buildUnionCategoryWhereClause", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")

    const repoRoot = join(__dirname, "..", "..", "..", "..")

    const readSites = [
      "lib/contracts/recompute/accrual-engine.ts",
      "lib/contracts/accrual-timeline/build-timeline.ts",
      "lib/contracts/accrual-timeline/overlay-only-path.ts",
      "lib/contracts/accrual-timeline/volume-series.ts",
      "lib/contracts/contract-accrual-spend.ts",
    ] as const

    for (const relative of readSites) {
      const full = join(repoRoot, relative)
      const src = readFileSync(full, "utf8")
      const hasBuild = src.includes("buildCategoryWhereClause")
      const hasUnion = src.includes("buildUnionCategoryWhereClause")
      expect(
        hasBuild || hasUnion,
        `${relative} should import the cog-category-filter helper — see AGENTS.md "COG in-term-scope" row`,
      ).toBe(true)
    }

    const getContract = readFileSync(join(repoRoot, "lib/actions/contracts/get-contract.ts"), "utf8")
    const currentSpend = readFileSync(
      join(repoRoot, "lib/contracts/contract-current-spend.ts"),
      "utf8",
    )
    expect(getContract).toContain("loadContractsCurrentSpend(")
    expect(currentSpend).toContain('from "@/lib/contracts/contract-accrual-spend"')
    expect(currentSpend).toContain("loadContractsAccrualSpend(")
  })
})
