import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import {
  matchOrCreateVendorId,
  deriveRebatePayPeriod,
  extractedContractCategoryIds,
} from "@/components/contracts/new-contract-helpers"

describe("deriveRebatePayPeriod", () => {
  it("prefers the explicit contract-level rebatePayPeriod", () => {
    expect(
      deriveRebatePayPeriod("quarterly", [{ evaluationPeriod: "annual" }]),
    ).toBe("quarterly")
  })

  it("falls back to a term's evaluationPeriod when the top-level field is null (Charles 2026-06-20)", () => {
    expect(
      deriveRebatePayPeriod(null, [
        { evaluationPeriod: "annual", paymentTiming: "quarterly" },
      ]),
    ).toBe("annual")
  })

  it("falls back to paymentTiming when no evaluationPeriod is present", () => {
    expect(deriveRebatePayPeriod(undefined, [{ paymentTiming: "semi_annual" }])).toBe(
      "semi_annual",
    )
  })

  it("returns undefined when nothing is available (form keeps its value)", () => {
    expect(deriveRebatePayPeriod(null, undefined)).toBeUndefined()
    expect(deriveRebatePayPeriod(null, [{}])).toBeUndefined()
  })
})

describe("matchOrCreateVendorId", () => {
  it("matches by case-insensitive prefix when name fragment is provided", () => {
    const vendors = [
      { id: "v1", name: "Stryker Corporation", displayName: null },
      { id: "v2", name: "Medtronic Inc.", displayName: "Medtronic" },
    ]
    expect(matchOrCreateVendorId("Stryker", vendors)).toBe("v1")
    expect(matchOrCreateVendorId("medtronic", vendors)).toBe("v2")
    expect(matchOrCreateVendorId("Medtronic Inc.", vendors)).toBe("v2")
  })

  it("returns null when vendorName is empty", () => {
    expect(matchOrCreateVendorId("", [{ id: "v1", name: "x", displayName: null }])).toBeNull()
    expect(matchOrCreateVendorId("   ", [])).toBeNull()
  })

  it("returns null (caller will create) when no vendor matches", () => {
    expect(matchOrCreateVendorId("BrandNew Corp", [{ id: "v1", name: "Stryker", displayName: null }])).toBeNull()
  })
})

describe("extractedContractCategoryIds", () => {
  const resolved = {
    "Sports Medicine": [{ id: "c-sm" }],
    "All Arthrex arthroscopy products": [{ id: "c-arth" }],
    "Unknown Widgets": [],
  }

  it("puts every resolved extracted category into the contract categories, in order, once", () => {
    expect(
      extractedContractCategoryIds({
        existingCategoryIds: [],
        labels: ["Sports Medicine", "All Arthrex arthroscopy products", " Sports Medicine "],
        resolved,
      }),
    ).toEqual(["c-sm", "c-arth"])
  })

  it("never invents a category for a label that resolved to nothing", () => {
    expect(
      extractedContractCategoryIds({
        existingCategoryIds: undefined,
        labels: ["Unknown Widgets", "Not even looked up", null, ""],
        resolved,
      }),
    ).toEqual([])
  })

  it("leaves categories the user already chose alone", () => {
    expect(
      extractedContractCategoryIds({
        existingCategoryIds: ["c-user"],
        labels: ["Sports Medicine"],
        resolved,
      }),
    ).toEqual([])
  })
})

describe("the new-contract form fills Categories from the extraction", () => {
  const code = readFileSync(
    join(process.cwd(), "components/contracts/new-contract-client.tsx"),
    "utf8",
  )

  it("resolves the extracted product categories with the term scope labels", () => {
    expect(code).toMatch(
      /const labelsToResolve = \[\.\.\.productCategoryLabels, \.\.\.scopeLabels\]/,
    )
    expect(code).toMatch(/resolveExtractedScopeCategories\(labelsToResolve,/)
  })

  it("sets categoryIds before save only when the user has none", () => {
    expect(code).toMatch(/existingCategoryIds: form\.getValues\("categoryIds"\)/)
    expect(code).toMatch(/form\.setValue\("categoryIds", extractedCategoryIds, AI_FILLED\)/)
  })

  it("stays form-side: no server save path fills contract categories from an extraction", () => {
    for (const rel of [
      "lib/actions/contracts/create.ts",
      "lib/actions/pending-contracts.ts",
      "lib/actions/imports/contract-import.ts",
    ]) {
      expect(readFileSync(join(process.cwd(), rel), "utf8")).not.toContain(
        "extractedContractCategoryIds",
      )
    }
  })
})
