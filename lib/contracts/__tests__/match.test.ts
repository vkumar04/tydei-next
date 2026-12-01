import { describe, it, expect } from "vitest"
import {
  matchCOGRecordToContract,
  cogCategoryCoveredByContract,
  PRICE_VARIANCE_THRESHOLD,
  type CogRecordForMatch,
  type ContractForMatch,
  type ContractPricingItemForMatch,
} from "../match"

const baseRecord: CogRecordForMatch = {
  facilityId: "fac-1",
  vendorId: "vendor-1",
  vendorName: "Acme Medical",
  vendorItemNo: "ITEM-100",
  unitCost: 100,
  quantity: 10,
  transactionDate: new Date("2026-03-15"),
}

const onContractItem = (
  overrides: Partial<ContractPricingItemForMatch> = {},
): ContractPricingItemForMatch => ({
  vendorItemNo: "ITEM-100",
  unitPrice: 100,
  listPrice: 120,
  ...overrides,
})

const baseContract = (
  overrides: Partial<ContractForMatch> = {},
): ContractForMatch => ({
  id: "c-1",
  vendorId: "vendor-1",
  status: "active",
  effectiveDate: new Date("2026-01-01"),
  expirationDate: new Date("2026-12-31"),
  facilityIds: ["fac-1"],
  pricingItems: [onContractItem()],
  ...overrides,
})

describe("matchCOGRecordToContract", () => {
  it("returns unknown_vendor when record has no vendorId", () => {
    const r = { ...baseRecord, vendorId: null }
    const result = matchCOGRecordToContract(r, [baseContract()])
    expect(result.status).toBe("unknown_vendor")
  })

  it("returns off_contract_item when vendor has no engine-eligible contracts", () => {
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({ status: "pending" }),
      baseContract({ id: "c-2", status: "draft" }),
    ])
    expect(result.status).toBe("off_contract_item")
  })

  it("returns out_of_scope when contract does not cover facility", () => {
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({ facilityIds: ["fac-other"] }),
    ])
    expect(result.status).toBe("out_of_scope")
  })

  // #2 (Vick 2026-05-31): grouped contracts must match COG from ANY
  // participating vendor against the contract's price-file ref numbers.
  it("matches a COG row from an ADDITIONAL group vendor by ref number", () => {
    const record = { ...baseRecord, vendorId: "vendor-2" } // a group member, not primary
    const grouped = baseContract({
      vendorId: "vendor-1", // primary
      additionalVendorIds: ["vendor-2", "vendor-3"],
    })
    const result = matchCOGRecordToContract(record, [grouped])
    expect(result.status).toBe("on_contract")
    if (result.status !== "on_contract") throw new Error("expected result.status === \"on_contract\"")
    expect(result.contractId).toBe("c-1")
  })

  it("does NOT match a vendor that is not in the group", () => {
    const record = { ...baseRecord, vendorId: "vendor-99" } // not primary, not additional
    const grouped = baseContract({
      vendorId: "vendor-1",
      additionalVendorIds: ["vendor-2"],
    })
    const result = matchCOGRecordToContract(record, [grouped])
    expect(result.status).toBe("off_contract_item")
  })

  it("returns out_of_scope when transactionDate is outside contract window", () => {
    const r = { ...baseRecord, transactionDate: new Date("2027-01-15") }
    const result = matchCOGRecordToContract(r, [baseContract()])
    expect(result.status).toBe("out_of_scope")
  })

  it("returns off_contract_item when vendor+facility+date match but item is not on contract", () => {
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({
        pricingItems: [onContractItem({ vendorItemNo: "OTHER-ITEM" })],
      }),
    ])
    expect(result.status).toBe("off_contract_item")
  })

  it("returns on_contract when item matches at contract price (within 2%)", () => {
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({
        pricingItems: [onContractItem({ unitPrice: 100, listPrice: 120 })],
      }),
    ])
    expect(result.status).toBe("on_contract")
    if (result.status !== "on_contract") throw new Error("expected result.status === \"on_contract\"")
    expect(result.contractId).toBe("c-1")
    expect(result.contractPrice).toBe(100)
    expect(result.savings).toBe(200)
  })

  it("surfaces matchedCategory from the pricing item (Charles N15)", () => {
    // Charles iMessage 2026-04-20 N15: "category from that pricing
    // file needs to map to the COG data." The matcher returns the
    // pricing-row's category on the result so recompute-cog can copy
    // it onto COG rows that came in without their own category.
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({
        pricingItems: [
          onContractItem({ unitPrice: 100, category: "Ortho-Trauma" }),
        ],
      }),
    ])
    if (result.status !== "on_contract") throw new Error("expected on_contract")
    expect(result.matchedCategory).toBe("Ortho-Trauma")
  })

  it("returns price_variance when actual is >2% above contract price", () => {
    const r = { ...baseRecord, unitCost: 110 } // 10% overpay
    const result = matchCOGRecordToContract(r, [baseContract()])
    expect(result.status).toBe("price_variance")
    if (result.status !== "price_variance") throw new Error("expected result.status === \"price_variance\"")
    expect(result.contractId).toBe("c-1")
    expect(result.contractPrice).toBe(100)
    expect(result.variancePercent).toBeCloseTo(10, 2)
  })

  it("returns on_contract when actual is within 2% of contract (edge)", () => {
    const r = { ...baseRecord, unitCost: 101.5 } // 1.5% — within threshold
    const result = matchCOGRecordToContract(r, [baseContract()])
    expect(result.status).toBe("on_contract")
  })

  it("vendorItemNo match is case-insensitive", () => {
    const r = { ...baseRecord, vendorItemNo: "item-100" }
    const result = matchCOGRecordToContract(r, [
      baseContract({
        pricingItems: [onContractItem({ vendorItemNo: "ITEM-100" })],
      }),
    ])
    expect(result.status).toBe("on_contract")
  })

  it("accepts 'expiring' status as active for match purposes", () => {
    const result = matchCOGRecordToContract(baseRecord, [
      baseContract({ status: "expiring" }),
    ])
    expect(result.status).toBe("on_contract")
  })

  it("exports PRICE_VARIANCE_THRESHOLD as 2", () => {
    expect(PRICE_VARIANCE_THRESHOLD).toBe(2)
  })

  // ─── Charles W1.W-C4: category-scope filter ──────────────────────
  describe("category scope (W1.W-C4)", () => {
    it("returns out_of_scope when a specific_category term doesn't cover the COG row", () => {
      const r: CogRecordForMatch = { ...baseRecord, category: "Arthroscopy" }
      const result = matchCOGRecordToContract(r, [
        baseContract({
          terms: [
            {
              appliesTo: "specific_category",
              categories: ["Spine", "Joint Replacement"],
            },
          ],
        }),
      ])
      expect(result.status).toBe("out_of_scope")
    })

    it("matches on_contract when the COG row's category is in the term's list", () => {
      const r: CogRecordForMatch = { ...baseRecord, category: "Spine" }
      const result = matchCOGRecordToContract(r, [
        baseContract({
          terms: [
            {
              appliesTo: "specific_category",
              categories: ["Spine", "Joint Replacement"],
            },
          ],
        }),
      ])
      expect(result.status).toBe("on_contract")
    })

    it("ignores category when ANY term is broadly scoped (all_products)", () => {
      const r: CogRecordForMatch = { ...baseRecord, category: "SomethingElse" }
      const result = matchCOGRecordToContract(r, [
        baseContract({
          terms: [
            { appliesTo: "specific_category", categories: ["Spine"] },
            { appliesTo: "all_products", categories: [] },
          ],
        }),
      ])
      expect(result.status).toBe("on_contract")
    })

    it("treats a contract with no terms as covering everything (pre-W1.W behavior)", () => {
      const r: CogRecordForMatch = { ...baseRecord, category: "WhateverCat" }
      const result = matchCOGRecordToContract(r, [baseContract({ terms: [] })])
      expect(result.status).toBe("on_contract")
    })

    it("treats a null COG category as out-of-scope against a category-locked contract", () => {
      const r: CogRecordForMatch = { ...baseRecord, category: null }
      const result = matchCOGRecordToContract(r, [
        baseContract({
          terms: [{ appliesTo: "specific_category", categories: ["Spine"] }],
        }),
      ])
      expect(result.status).toBe("out_of_scope")
    })
  })
})

describe("matchCOGRecordToContract — reference-number fallback", () => {
  const base = {
    id: "c1",
    vendorId: "v-primary",
    additionalVendorIds: ["v-secondary"],
    status: "active" as const,
    effectiveDate: new Date("2026-01-01"),
    expirationDate: null,
    facilityIds: ["f1"],
  }

  it("matches by reference number when SKU is absent (membership, no savings)", () => {
    const contract: ContractForMatch = {
      ...base,
      pricingItems: [{ vendorItemNo: "SKU-A", unitPrice: 100, listPrice: 120 }],
      referenceNumbers: ["mfr-123"],
    }
    const record: CogRecordForMatch = {
      facilityId: "f1",
      vendorId: "v-secondary",
      vendorName: "Smith & Nephew, Inc.",
      vendorItemNo: "DIFFERENT-SKU",
      manufacturerNo: "MFR-123",
      unitCost: 100,
      quantity: 2,
      transactionDate: new Date("2026-03-01"),
    }
    const result = matchCOGRecordToContract(record, [contract])
    expect(result.status).toBe("on_contract")
    if (result.status !== "on_contract") throw new Error("expected result.status === \"on_contract\"")
    expect(result.contractId).toBe("c1")
    expect(result.savings).toBe(0)
  })

  it("resolves when COG row has no vendorItemNo but a manufacturerNo in the reference set", () => {
    const contract: ContractForMatch = {
      ...base,
      pricingItems: [{ vendorItemNo: "SKU-A", unitPrice: 50, listPrice: null }],
      referenceNumbers: ["mfr-999"],
    }
    const record: CogRecordForMatch = {
      facilityId: "f1",
      vendorId: "v-primary",
      vendorName: "ACME",
      vendorItemNo: null,
      manufacturerNo: "MFR-999",
      unitCost: 50,
      quantity: 1,
      transactionDate: new Date("2026-02-01"),
    }
    const result = matchCOGRecordToContract(record, [contract])
    expect(result.status).toBe("on_contract")
  })

  it("SKU match takes precedence and carries price over a reference-number membership", () => {
    const contract: ContractForMatch = {
      ...base,
      pricingItems: [{ vendorItemNo: "SKU-A", unitPrice: 100, listPrice: 120 }],
      referenceNumbers: ["mfr-123"],
    }
    const record: CogRecordForMatch = {
      facilityId: "f1",
      vendorId: "v-primary",
      vendorName: "ACME",
      vendorItemNo: "SKU-A",
      manufacturerNo: "MFR-123",
      unitCost: 100,
      quantity: 3,
      transactionDate: new Date("2026-03-01"),
    }
    const result = matchCOGRecordToContract(record, [contract])
    expect(result.status).toBe("on_contract")
    if (result.status !== "on_contract") throw new Error("expected result.status === \"on_contract\"")
    expect(result.savings).toBe((120 - 100) * 3)
  })

  // Charles 2026-06-06 — ref-number matching is now normalized with
  // normalizeSku (case + whitespace fold) like SKUs, so a grouped vendor's
  // COG row whose manufacturerNo differs only by case/whitespace from the
  // contract term's referenceNumbers still resolves on_contract.
  it("normalizes case + whitespace on the reference-number key (grouped vendor)", () => {
    const contract: ContractForMatch = {
      ...base,
      // Stored on the term as a human-entered ref; recompute pre-normalizes,
      // but the matcher must also tolerate raw/mixed-format contract-side refs.
      pricingItems: [{ vendorItemNo: "SKU-A", unitPrice: 100, listPrice: 120 }],
      referenceNumbers: ["REF 6-820-00"],
    }
    const record: CogRecordForMatch = {
      facilityId: "f1",
      // Purchased by the group's SECONDARY vendor with a totally different SKU.
      vendorId: "v-secondary",
      vendorName: "Different Vendor Name LLC",
      vendorItemNo: "VENDOR-B-SKU",
      // Same reference number, drifted by case + internal whitespace.
      manufacturerNo: "ref 6-820-00",
      unitCost: 100,
      quantity: 1,
      transactionDate: new Date("2026-03-01"),
    }
    const result = matchCOGRecordToContract(record, [contract])
    expect(result.status).toBe("on_contract")
    if (result.status !== "on_contract") throw new Error("expected result.status === \"on_contract\"")
    expect(result.contractId).toBe("c1")
  })

  // Conservative-by-design: normalizeSku preserves hyphens, so a ref with
  // separators must NOT collapse onto a separator-stripped variant.
  it("keeps hyphenated reference numbers distinct (does not strip separators)", () => {
    const contract: ContractForMatch = {
      ...base,
      pricingItems: [],
      referenceNumbers: ["6-820-00"],
    }
    const record: CogRecordForMatch = {
      facilityId: "f1",
      vendorId: "v-secondary",
      vendorName: "X",
      vendorItemNo: null,
      manufacturerNo: "682000",
      unitCost: 10,
      quantity: 1,
      transactionDate: new Date("2026-03-01"),
    }
    const result = matchCOGRecordToContract(record, [contract])
    expect(result.status).toBe("off_contract_item")
  })
})

// 2026-06-09 (Charles "I selected every category … not all the spend is
// brought in. The category check must be off"): the eligibility gate must
// compare category names canonically (case / separator / word-order / plural
// insensitive), not by raw string equality — else a COG row stored as "Joint
// replacement" gets tagged out_of_scope against the selected "Joint
// Replacement", under-counting eligible spend and inflating "Pre-Match".
describe("cogCategoryCoveredByContract — canonical category match", () => {
  const term = (categories: string[]) => [
    { appliesTo: "specific_category" as const, categories },
  ]

  it("no terms / no scope ⇒ covered (no narrowing)", () => {
    expect(cogCategoryCoveredByContract("Anything", undefined)).toBe(true)
    expect(cogCategoryCoveredByContract("Anything", [])).toBe(true)
  })

  it("matches despite casing / word-order / separator drift", () => {
    const t = term(["Joint Replacement"])
    expect(cogCategoryCoveredByContract("Joint Replacement", t)).toBe(true)
    expect(cogCategoryCoveredByContract("Joint replacement", t)).toBe(true)
    expect(cogCategoryCoveredByContract("JOINT REPLACEMENT", t)).toBe(true)
    expect(cogCategoryCoveredByContract("Replacement Joint", t)).toBe(true)
    expect(cogCategoryCoveredByContract("Joint-Replacement", t)).toBe(true)
  })

  it("still excludes genuinely different categories", () => {
    const t = term(["Joint Replacement"])
    expect(cogCategoryCoveredByContract("Spine", t)).toBe(false)
    expect(cogCategoryCoveredByContract("Arthroscopy", t)).toBe(false)
  })

  it("null COG category is out-of-scope for a category-locked contract", () => {
    expect(cogCategoryCoveredByContract(null, term(["Joint Replacement"]))).toBe(
      false,
    )
  })
})
