import { describe, expect, it } from "vitest"
import {
  matchCOGRecordToContract,
  type CogRecordForMatch,
  type ContractForMatch,
} from "../match"
import {
  COG_MATCH_STATUSES,
  cogMatchContractWhere,
  isCogMatchContract,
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
  it("a contract the cron expired after its end date keeps its in-term matches; out-of-term purchases still do not match", () => {
    const active = matchAll("active")
    expect(matchAll("expiring")).toEqual(active)
    expect(matchAll("expired")).toEqual(active)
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

  it("a contract stored as expired before its end date matches nothing", () => {
    const manual: ContractForMatch = {
      ...contract("expired"),
      effectiveDate: new Date("2024-01-01"),
      expirationDate: new Date("2099-12-31"),
    }
    const inTerm = record({ transactionDate: new Date("2024-06-15") })
    expect(matchCOGRecordToContract(inTerm, [manual]).status).toBe("off_contract_item")
    expect(
      matchCOGRecordToContract(inTerm, [{ ...manual, status: "active" }]).status,
    ).toBe("on_contract")
  })

  it("a purchase dated after the term does not match, whatever the stored status", () => {
    const late = record({ transactionDate: new Date("2025-01-02") })
    for (const status of ["active", "expiring", "expired"] as const) {
      expect(matchCOGRecordToContract(late, [contract(status)])).toEqual({
        status: "out_of_scope",
        reason: "no contract covers this date",
      })
    }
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
    const asOf = new Date("2026-06-01")
    expect(COG_MATCH_STATUSES).toEqual(["active", "expiring"])
    expect(cogMatchContractWhere(asOf)).toEqual({
      OR: [
        { status: { in: ["active", "expiring"] } },
        { status: "expired", expirationDate: { lt: asOf } },
      ],
    })
    const past = new Date("2026-05-31")
    const future = new Date("2026-06-02")
    expect(
      (["active", "expiring", "expired", "draft", "pending"] as const).map((status) =>
        isCogMatchContract({ status, expirationDate: past }, asOf),
      ),
    ).toEqual([true, true, true, false, false])
    expect(isCogMatchContract({ status: "expired", expirationDate: future }, asOf)).toBe(false)
    expect(isCogMatchContract({ status: "expired", expirationDate: null }, asOf)).toBe(false)
    expect(isCogMatchContract({ status: "active", expirationDate: future }, asOf)).toBe(true)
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
