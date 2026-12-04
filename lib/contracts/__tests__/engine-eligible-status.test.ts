import { describe, expect, it } from "vitest"
import {
  matchCOGRecordToContract,
  type CogRecordForMatch,
  type ContractForMatch,
} from "../match"
import {
  COG_MATCH_STATUSES,
  cogMatchContractWhere,
  isCogMatchStatus,
  ENGINE_ELIGIBLE_STATUSES,
  engineEligibleContractOnDateWhere,
  engineEligibleContractWhere,
  isEngineEligibleStatus,
} from "../lifecycle-status"

const contract = (status: ContractForMatch["status"]): ContractForMatch => ({
  id: "c-1",
  vendorId: "vendor-1",
  additionalVendorIds: ["vendor-2"],
  status,
  effectiveDate: new Date("2024-01-01"),
  expirationDate: new Date("2024-12-31"),
  facilityIds: ["fac-1"],
  referenceNumbers: ["REF-9"],
  terms: [{ appliesTo: "specific_category", categories: ["Spine"] }],
  pricingItems: [
    { vendorItemNo: "ITEM-100", unitPrice: 100, listPrice: 120 },
    { vendorItemNo: "ITEM-200", unitPrice: 50, listPrice: null },
  ],
})

const record = (overrides: Partial<CogRecordForMatch>): CogRecordForMatch => ({
  facilityId: "fac-1",
  vendorId: "vendor-1",
  vendorName: "Acme",
  vendorItemNo: "ITEM-100",
  unitCost: 100,
  quantity: 1,
  transactionDate: new Date("2024-06-15"),
  category: "Spine",
  ...overrides,
})

const cogSet: CogRecordForMatch[] = [
  record({}),
  record({ vendorItemNo: "item-100 ", unitCost: 112 }),
  record({ vendorItemNo: "ITEM-200", unitCost: 49 }),
  record({ vendorItemNo: null, manufacturerNo: "ref-9" }),
  record({ vendorId: "vendor-2" }),
  record({ vendorItemNo: "ITEM-999" }),
  record({ transactionDate: new Date("2023-12-31") }),
  record({ transactionDate: new Date("2025-01-02") }),
  record({ facilityId: "fac-2" }),
  record({ category: "Cardio" }),
  record({ vendorId: "vendor-3" }),
  record({ vendorId: null }),
]

const matchAll = (status: ContractForMatch["status"]) =>
  cogSet.map((r) => matchCOGRecordToContract(r, [contract(status)]))

describe("contract statuses the engines read", () => {
  it("the COG matcher reads stored active and expiring contracts only; a stored expired contract matches nothing", () => {
    const active = matchAll("active")
    expect(matchAll("expiring")).toEqual(active)
    expect(matchAll("expired").map((m) => m.status)).toEqual([
      ...Array(10).fill("off_contract_item"),
      "off_contract_item",
      "unknown_vendor",
    ])
    expect(active.map((m) => m.status)).toEqual([
      "on_contract",
      "price_variance",
      "on_contract",
      "on_contract",
      "on_contract",
      "off_contract_item",
      "out_of_scope",
      "out_of_scope",
      "out_of_scope",
      "out_of_scope",
      "off_contract_item",
      "unknown_vendor",
    ])
  })

  it("never matches draft or pending contracts", () => {
    for (const status of ["draft", "pending"] as const) {
      for (const m of matchAll(status)) {
        expect(m.status).not.toBe("on_contract")
        expect(m.status).not.toBe("price_variance")
      }
    }
  })

  it("exposes the COG matcher's set as a where clause and a predicate", () => {
    expect(COG_MATCH_STATUSES).toEqual(["active", "expiring"])
    expect(cogMatchContractWhere()).toEqual({ status: { in: ["active", "expiring"] } })
    expect(["active", "expiring", "expired", "draft", "pending"].map(isCogMatchStatus)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
  })

  it("exposes the eligible set as a where clause and a predicate", () => {
    expect(ENGINE_ELIGIBLE_STATUSES).toEqual(["active", "expiring", "expired"])
    expect(engineEligibleContractWhere()).toEqual({
      status: { in: ["active", "expiring", "expired"] },
    })
    expect(["active", "expiring", "expired", "draft", "pending"].map(isEngineEligibleStatus)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
  })

  it("scopes an on-date where to contracts whose term covers that date", () => {
    const date = new Date("2024-06-15")
    expect(engineEligibleContractOnDateWhere(date)).toEqual({
      status: { in: ["active", "expiring", "expired"] },
      effectiveDate: { lte: date },
      expirationDate: { gte: date },
    })
  })
})
