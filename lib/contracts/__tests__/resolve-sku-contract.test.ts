import { describe, expect, it } from "vitest"
import { resolveSkuContract } from "@/lib/contracts/resolve-sku-contract"

const a = { contractId: "a", price: 10 }
const b = { contractId: "b", price: 12 }

describe("resolveSkuContract", () => {
  it("prefers the PO line's contract, then the PO's contract, when it carries the SKU", () => {
    expect(resolveSkuContract([a, b], { poLineContractId: "b", poContractId: "a" })).toEqual({
      kind: "resolved",
      candidate: b,
      source: "po_line",
      otherContractCount: 1,
    })
    expect(resolveSkuContract([a, b], { poLineContractId: "x", poContractId: "a" })).toMatchObject({
      kind: "resolved",
      candidate: a,
      source: "po",
    })
  })

  it("uses the single in-force contract that carries the SKU", () => {
    expect(resolveSkuContract([a, a], { poLineContractId: null, poContractId: "x" })).toEqual({
      kind: "resolved",
      candidate: a,
      source: "only_contract",
      otherContractCount: 0,
    })
  })

  it("takes the first candidate when two or more contracts carry the SKU and nothing links one", () => {
    expect(resolveSkuContract([b, a], { poLineContractId: null, poContractId: null })).toEqual({
      kind: "resolved",
      candidate: b,
      source: "first_match",
      otherContractCount: 1,
    })
  })

  it("returns none when no in-force contract carries the SKU", () => {
    expect(resolveSkuContract([], { poLineContractId: "a", poContractId: "a" })).toEqual({ kind: "none" })
  })
})
