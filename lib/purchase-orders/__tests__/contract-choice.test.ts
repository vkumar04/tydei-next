import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/db", () => ({ prisma: {} }))

import { resolveExactProductMatch } from "@/lib/purchase-orders/exact-match"
import {
  contractPriceInForceOn,
  loadContractPricesBySku,
  resolvePOLineContracts,
} from "@/lib/purchase-orders/line-contracts"
import { rankPOProducts } from "@/lib/purchase-orders/product-search"
import { isPriceVariance } from "@/lib/contracts/compliance"

const product = (
  id: string,
  vendorItemNo: string,
  contractId: string | null,
  unitPrice = 100,
) => ({
  id,
  vendorItemNo,
  onContract: contractId !== null,
  contractId,
  contractName: contractId,
  unitPrice,
})

describe("resolveExactProductMatch", () => {
  it("asks for a choice when the item number is priced on two contracts", () => {
    const match = resolveExactProductMatch(
      [
        product("a", "5536-B-500", "MAKO", 4249.5),
        product("b", "5536-b-500", "Flex", 3999),
        product("c", "5536-B-500-X", "Flex"),
      ],
      " 5536-B-500 ",
    )
    expect(match).toEqual({
      kind: "choose",
      options: [
        expect.objectContaining({ contractId: "MAKO" }),
        expect.objectContaining({ contractId: "Flex" }),
      ],
    })
  })

  it("adds the single contract row when only one contract prices the item", () => {
    const match = resolveExactProductMatch(
      [product("cog", "AR-1", null, 90), product("k", "AR-1", "Arthrex", 80)],
      "ar-1",
    )
    expect(match).toEqual({ kind: "one", product: expect.objectContaining({ id: "k" }) })
  })

  it("falls back to an off-contract row, then to none", () => {
    expect(resolveExactProductMatch([product("cog", "Z-1", null)], "Z-1")).toEqual({
      kind: "one",
      product: expect.objectContaining({ id: "cog" }),
    })
    expect(resolveExactProductMatch([product("cog", "Z-1", null)], "Z-2")).toEqual({
      kind: "none",
    })
  })
})

describe("rankPOProducts with one item on two contracts", () => {
  it("lists both contract rows, ordered by contract name", () => {
    const price = (pricingId: string, contractName: string, unitPrice: number) => ({
      pricingId,
      contractId: `c-${contractName}`,
      contractName,
      contractEffectiveDate: new Date("2025-01-01"),
      contractExpirationDate: new Date("2027-01-01"),
      vendorItemNo: "5536-B-500",
      description: "Insert",
      category: null,
      unitPrice,
      listPrice: null,
      uom: "EA",
      pricingEffectiveDate: null,
      pricingExpirationDate: null,
    })
    const results = rankPOProducts({
      query: "5536-B-500",
      contractPrices: [price("z", "MAKO", 4249.5), price("a", "Flex", 3999)],
      offContract: [],
      limit: 10,
    })
    expect(results.map((r) => [r.contractName, r.unitPrice])).toEqual([
      ["Flex", 3999],
      ["MAKO", 4249.5],
    ])
  })
})

describe("pricing row dates", () => {
  const window = {
    pricingEffectiveDate: new Date("2026-01-01"),
    pricingExpirationDate: new Date("2026-06-30"),
  }

  it("treats a row as in force inside its own dates only", () => {
    expect(contractPriceInForceOn(window, new Date("2025-12-31"))).toBe(false)
    expect(contractPriceInForceOn(window, new Date("2026-01-01"))).toBe(true)
    expect(contractPriceInForceOn(window, new Date("2026-06-30"))).toBe(true)
    expect(contractPriceInForceOn(window, new Date("2026-07-01"))).toBe(false)
    expect(
      contractPriceInForceOn(
        { pricingEffectiveDate: null, pricingExpirationDate: null },
        new Date("2030-01-01"),
      ),
    ).toBe(true)
  })

  function db(rows: Record<string, unknown>[]) {
    return {
      $queryRaw: vi.fn(async () => rows.map((r) => ({ id: r.id }))),
      contractPricing: { findMany: vi.fn(async () => rows) },
      contract: {
        findMany: vi.fn(async () => [
          {
            id: "c-old",
            name: "Old",
            effectiveDate: new Date("2020-01-01"),
            expirationDate: new Date("2030-01-01"),
          },
          {
            id: "c-new",
            name: "New",
            effectiveDate: new Date("2020-01-01"),
            expirationDate: new Date("2030-01-01"),
          },
        ]),
      },
    }
  }
  const row = (id: string, contractId: string, unitPrice: number, from: string | null, to: string | null) => ({
    id,
    contractId,
    vendorItemNo: "SKU-1",
    description: null,
    category: null,
    unitPrice,
    listPrice: null,
    uom: "EA",
    effectiveDate: from ? new Date(from) : null,
    expirationDate: to ? new Date(to) : null,
  })

  it("drops a pricing row whose own dates exclude the order date", async () => {
    const client = db([
      row("p-old", "c-old", 50, "2020-01-01", "2025-12-31"),
      row("p-new", "c-new", 60, "2026-01-01", null),
    ])
    const prices = await loadContractPricesBySku(
      client as never,
      [
        { id: "c-old", name: "Old", effectiveDate: new Date("2020-01-01"), expirationDate: new Date("2030-01-01") },
        { id: "c-new", name: "New", effectiveDate: new Date("2020-01-01"), expirationDate: new Date("2030-01-01") },
      ],
      ["SKU-1"],
      new Date("2026-03-01"),
    )
    expect(prices.get("sku-1")?.map((p) => p.contractId)).toEqual(["c-new"])
  })

  it("links a line to the contract whose pricing row is in force on the order date", async () => {
    const client = db([
      row("p-old", "c-old", 50, "2020-01-01", "2025-12-31"),
      row("p-new", "c-new", 60, "2026-01-01", null),
    ])
    const early = await resolvePOLineContracts(
      client as never,
      {},
      [{ vendorItemNo: "SKU-1", unitPrice: 50 }],
      new Date("2025-06-01"),
    )
    const late = await resolvePOLineContracts(
      client as never,
      {},
      [{ vendorItemNo: "SKU-1", unitPrice: 50 }],
      new Date("2026-06-01"),
    )
    expect(early.lines[0]).toMatchObject({ contractId: "c-old", contractPrice: 50 })
    expect(late.lines[0]).toMatchObject({ contractId: "c-new", contractPrice: 60 })
  })
})

describe("isPriceVariance", () => {
  it("flags a price more than 5% above the contract price, as compliance does", () => {
    expect(isPriceVariance(105, 100)).toBe(false)
    expect(isPriceVariance(105.01, 100)).toBe(true)
    expect(isPriceVariance(80, 100)).toBe(false)
    expect(isPriceVariance(120, null)).toBe(false)
    expect(isPriceVariance(120, 0)).toBe(false)
  })
})
