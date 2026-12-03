import { describe, expect, it } from "vitest"
import {
  pickLineContract,
  poLineItemNumber,
  poLineSkuKey,
  summarizePOContract,
} from "@/lib/purchase-orders/resolve-line-contract"
import { rankPOProducts } from "@/lib/purchase-orders/product-search"
import {
  poLineAttribution,
  poLineBelongsToContract,
  poLineCountsForRebate,
  poLinesForContract,
  type POComplianceCandidate,
} from "@/lib/contracts/po-compliance-lines"
import { itemCountLabel, poContractLabel } from "@/lib/purchase-orders/labels"
import { isRetiredVendorName } from "@/lib/vendors/retired-vendor"
import {
  PO_COMMITTED_STATUSES,
  PO_STATUS_CONFIRMATION,
  isPOCommitted,
} from "@/lib/purchase-orders/status-flow"
import { toCSV } from "@/lib/reports/csv-export"

const mako = {
  contractId: "c-mako",
  contractName: "MAKO",
  contractEffectiveDate: new Date("2025-01-27"),
  contractExpirationDate: new Date("2027-12-31"),
  unitPrice: 4249.5,
}
const flex = {
  contractId: "c-flex",
  contractName: "Flex",
  contractEffectiveDate: new Date("2021-01-05"),
  contractExpirationDate: new Date("2028-01-05"),
  unitPrice: 4100,
}

describe("PO line item numbers", () => {
  it("keys a line by vendorItemNo, then sku, through normalizeSku", () => {
    expect(poLineSkuKey({ vendorItemNo: " AR-8400 cds ", sku: "other" })).toBe("ar-8400cds")
    expect(poLineSkuKey({ vendorItemNo: null, sku: "0702-020-000" })).toBe("0702-020-000")
    expect(poLineSkuKey({ vendorItemNo: "  ", sku: undefined })).toBe("")
  })

  it("shows the sku as the item number when vendorItemNo is blank", () => {
    expect(poLineItemNumber({ vendorItemNo: null, sku: "0702-020-000" })).toBe("0702-020-000")
    expect(poLineItemNumber({ vendorItemNo: "AR-1", sku: "x" })).toBe("AR-1")
    expect(poLineItemNumber({ vendorItemNo: "", sku: " " })).toBeNull()
  })
})

describe("pickLineContract", () => {
  it("finds nothing when no contract prices the item", () => {
    expect(pickLineContract([], {})).toEqual({ kind: "none" })
  })

  it("honours the line's contract, then the PO's contract, when it prices the item", () => {
    expect(pickLineContract([mako, flex], { contractId: "c-flex" })).toEqual({ kind: "contract", candidate: flex })
    expect(pickLineContract([mako, flex], { poContractId: "c-mako" })).toEqual({ kind: "contract", candidate: mako })
    expect(
      pickLineContract([mako, flex], { contractId: "c-flex", poContractId: "c-mako" }),
    ).toEqual({ kind: "contract", candidate: flex })
  })

  it("takes the single contract that prices the item, ignoring a foreign request", () => {
    expect(pickLineContract([mako], { contractId: "c-foreign" })).toEqual({ kind: "contract", candidate: mako })
  })

  it("never picks by price or id when two contracts price the item and nothing links one", () => {
    expect(pickLineContract([flex, mako], {})).toEqual({
      kind: "ambiguous",
      contractIds: ["c-flex", "c-mako"],
    })
    expect(pickLineContract([mako, flex], { contractId: "c-foreign" })).toEqual({
      kind: "ambiguous",
      contractIds: ["c-flex", "c-mako"],
    })
  })
})

describe("summarizePOContract", () => {
  it("sets the PO contract when every on-contract line shares one contract", () => {
    expect(
      summarizePOContract([{ contractId: "c1" }, { contractId: "c1" }, { contractId: null }]),
    ).toEqual({ contractId: "c1", isOffContract: false, contractIds: ["c1"] })
  })

  it("leaves the PO contract empty when lines span contracts, without calling it off-contract", () => {
    expect(summarizePOContract([{ contractId: "c2" }, { contractId: "c1" }])).toEqual({
      contractId: null,
      isOffContract: false,
      contractIds: ["c1", "c2"],
    })
  })

  it("marks a PO with no linked line off-contract", () => {
    expect(summarizePOContract([{ contractId: null }])).toEqual({
      contractId: null,
      isOffContract: true,
      contractIds: [],
    })
  })
})

describe("rankPOProducts", () => {
  const price = (pricingId: string, vendorItemNo: string, contractId = "c1") => ({
    pricingId,
    contractId,
    contractName: `Contract ${contractId}`,
    contractEffectiveDate: new Date("2025-01-01"),
    contractExpirationDate: new Date("2027-01-01"),
    vendorItemNo,
    description: `Item ${vendorItemNo}`,
    category: null,
    unitPrice: 100,
    listPrice: 150,
    uom: "EA",
    pricingEffectiveDate: null,
    pricingExpirationDate: null,
  })
  const off = (id: string, source: "catalog" | "cog", vendorItemNo: string) => ({
    id,
    source,
    vendorItemNo,
    description: `Off ${vendorItemNo}`,
    unitPrice: 90,
    listPrice: null,
    uom: "EA",
    category: null,
  })

  it("lists contract items first at the contract price, then catalog, then purchase history", () => {
    const results = rankPOProducts({
      query: "ab",
      contractPrices: [price("p1", "AB-2")],
      offContract: [off("g1", "cog", "AB-9"), off("f1", "catalog", "AB-5")],
      limit: 10,
    })
    expect(results.map((r) => [r.source, r.vendorItemNo, r.onContract])).toEqual([
      ["contract", "AB-2", true],
      ["catalog", "AB-5", false],
      ["cog", "AB-9", false],
    ])
    expect(results[0]).toMatchObject({
      contractId: "c1",
      contractName: "Contract c1",
      unitPrice: 100,
      contractPrice: 100,
    })
    expect(results[1]).toMatchObject({ contractId: null, contractPrice: null, unitPrice: 90 })
  })

  it("puts the exact item number first and drops off-contract copies of a contract item", () => {
    const results = rankPOProducts({
      query: "ab 5",
      contractPrices: [price("p1", "AB-2"), price("p2", "AB5"), price("p2", "AB5")],
      offContract: [off("g1", "cog", "ab5"), off("f1", "catalog", "AB5 ")],
      limit: 10,
    })
    expect(results.map((r) => r.id)).toEqual(["contract:p2", "contract:p1"])
  })

  it("keeps one row per contract when two contracts price the same item", () => {
    const results = rankPOProducts({
      contractPrices: [price("p1", "X-1", "c1"), price("p2", "x-1", "c2")],
      offContract: [],
      limit: 10,
    })
    expect(results.map((r) => r.contractId).sort()).toEqual(["c1", "c2"])
  })
})

describe("compliance line attribution", () => {
  const candidates = new Map<string, POComplianceCandidate[]>([
    ["mako-1", [mako]],
    ["flex-1", [flex]],
    ["both-1", [mako, flex]],
  ])
  const line = (over: Partial<Parameters<typeof poLineBelongsToContract>[0]>) => ({
    lineContractId: null,
    poContractId: null,
    vendorItemNo: null,
    sku: null,
    unitPrice: 10,
    orderDate: new Date("2026-06-01"),
    ...over,
  })

  it("counts a linked line only for its own contract", () => {
    const linked = line({ lineContractId: "c-mako", vendorItemNo: "FLEX-1" })
    expect(poLineBelongsToContract(linked, "c-mako", candidates)).toBe(true)
    expect(poLineBelongsToContract(linked, "c-flex", candidates)).toBe(false)
  })

  it("prefers the PO's contract for an unlinked line only when that contract prices the item", () => {
    const onBoth = line({ poContractId: "c-flex", vendorItemNo: "BOTH-1", unitPrice: 4249.5 })
    expect(poLineBelongsToContract(onBoth, "c-flex", candidates)).toBe(true)
    expect(poLineBelongsToContract(onBoth, "c-mako", candidates)).toBe(false)
    const makoItem = line({ poContractId: "c-flex", vendorItemNo: "MAKO-1" })
    expect(poLineBelongsToContract(makoItem, "c-mako", candidates)).toBe(true)
    expect(poLineBelongsToContract(makoItem, "c-flex", candidates)).toBe(false)
  })

  it("treats an off-contract line the same on a single-contract PO and on an all-off-contract PO", () => {
    const onSingle = line({ poContractId: "c-flex", vendorItemNo: "QA-CUSTOM-001" })
    const onNone = line({ poContractId: null, vendorItemNo: "QA-CUSTOM-001" })
    for (const l of [onSingle, onNone]) {
      expect(poLineAttribution(l, candidates)).toEqual({ kind: "off_contract" })
      expect(poLineBelongsToContract(l, "c-mako", candidates)).toBe(true)
      expect(poLineBelongsToContract(l, "c-flex", candidates)).toBe(true)
    }
  })

  it("ignores a pricing row outside its own dates", () => {
    const dated = new Map<string, POComplianceCandidate[]>([
      ["dated-1", [{ ...mako, pricingEffectiveDate: new Date("2026-07-01"), pricingExpirationDate: null }]],
    ])
    const before = line({ vendorItemNo: "DATED-1", orderDate: new Date("2026-06-01") })
    const after = line({ vendorItemNo: "DATED-1", orderDate: new Date("2026-07-02") })
    expect(poLineAttribution(before, dated)).toEqual({ kind: "off_contract" })
    expect(poLineAttribution(after, dated)).toEqual({ kind: "contract", contractId: "c-mako" })
  })

  it("attributes an unlinked line to the contract that prices its item", () => {
    const makoLine = line({ vendorItemNo: "mako-1" })
    expect(poLineBelongsToContract(makoLine, "c-mako", candidates)).toBe(true)
    expect(poLineBelongsToContract(makoLine, "c-flex", candidates)).toBe(false)
  })

  it("matches an unlinked line through the sku when vendorItemNo is blank", () => {
    const skuOnly = line({ sku: " FLEX-1 " })
    expect(poLineBelongsToContract(skuOnly, "c-flex", candidates)).toBe(true)
    expect(poLineBelongsToContract(skuOnly, "c-mako", candidates)).toBe(false)
  })

  it("leaves an unlinked item priced on two contracts ambiguous: it counts for compliance on both and for no rebate", () => {
    const atMako = line({ vendorItemNo: "BOTH-1", unitPrice: 4249.5 })
    expect(poLineAttribution(atMako, candidates)).toEqual({
      kind: "ambiguous",
      contractIds: ["c-flex", "c-mako"],
    })
    expect(
      poLinesForContract({ contractId: "c-mako", candidatesBySku: candidates, lines: [atMako] }),
    ).toEqual([atMako])
    expect(
      poLinesForContract({ contractId: "c-flex", candidatesBySku: candidates, lines: [atMako] }),
    ).toEqual([atMako])
    expect(poLineCountsForRebate(poLineAttribution(atMako, candidates), "c-mako")).toBe(false)
    expect(poLineCountsForRebate(poLineAttribution(atMako, candidates), "c-flex")).toBe(false)
  })

  it("ignores a contract that was not in force on the order date", () => {
    const early = line({ vendorItemNo: "BOTH-1", unitPrice: 4249.5, orderDate: new Date("2024-06-01") })
    expect(poLineBelongsToContract(early, "c-flex", candidates)).toBe(true)
    expect(poLineBelongsToContract(early, "c-mako", candidates)).toBe(false)
  })

  it("counts a purchase priced on no contract against each of the vendor's contracts", () => {
    const offContract = line({ vendorItemNo: "QA-CUSTOM-001" })
    expect(poLineBelongsToContract(offContract, "c-mako", candidates)).toBe(true)
    expect(poLineBelongsToContract(offContract, "c-flex", candidates)).toBe(true)
  })
})

describe("PO labels and status rules", () => {
  it("pluralises the item count", () => {
    expect(itemCountLabel(1)).toBe("1 item")
    expect(itemCountLabel(0)).toBe("0 items")
    expect(itemCountLabel(3)).toBe("3 items")
  })

  it("labels the PO contract", () => {
    expect(poContractLabel({ isOffContract: false, contract: { name: "Flex" } })).toBe("Flex")
    expect(poContractLabel({ isOffContract: false, contract: null })).toBe("On contract")
    expect(
      poContractLabel({ isOffContract: false, contract: null }, ["Flex", "MAKO", null, "Flex"]),
    ).toBe("Multiple contracts")
    expect(poContractLabel({ isOffContract: false, contract: null }, ["Flex", null])).toBe(
      "On contract",
    )
    expect(poContractLabel({ isOffContract: true, contract: null })).toBe("Off-contract")
  })

  it("counts only approved, sent and completed orders as committed", () => {
    expect([...PO_COMMITTED_STATUSES]).toEqual(["approved", "sent", "completed"])
    expect(isPOCommitted("draft")).toBe(false)
    expect(isPOCommitted("pending")).toBe(false)
    expect(isPOCommitted("cancelled")).toBe(false)
    expect(isPOCommitted("sent")).toBe(true)
  })

  it("asks for confirmation before cancelling or completing", () => {
    expect(Object.keys(PO_STATUS_CONFIRMATION).sort()).toEqual(["cancelled", "completed"])
  })

  it("recognises retired vendors by name", () => {
    expect(isRetiredVendorName("DO NOT USE - DEPUY SYNTHES - USE J&J 226")).toBe(true)
    expect(isRetiredVendorName("do not use key surgical")).toBe(true)
    expect(isRetiredVendorName("Stryker")).toBe(false)
    expect(isRetiredVendorName("Donot Usetech")).toBe(false)
    expect(isRetiredVendorName(null)).toBe(false)
  })
})

describe("CSV export of negative numbers", () => {
  it("writes a negative number as a number and still neutralises formulas", () => {
    const csv = toCSV({
      columns: [
        { key: "amount", label: "Amount" },
        { key: "note", label: "Note" },
      ],
      rows: [
        { amount: -125.5, note: "-SUM(A1)" },
        { amount: "-42", note: "=1+1" },
      ],
    })
    expect(csv.split("\n")).toEqual([
      '"Amount","Note"',
      '"-125.5","\'-SUM(A1)"',
      '"-42","\'=1+1"',
    ])
  })
})
