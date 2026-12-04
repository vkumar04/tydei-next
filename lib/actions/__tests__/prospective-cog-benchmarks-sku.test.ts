import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(async (_call: unknown) => [] as unknown[]),
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) =>
      mocks.queryRaw({ strings, values }),
  },
}))
vi.mock("@/lib/actions/auth", () => ({
  requireFacility: vi.fn(async () => ({ facility: { id: "fac-1" }, user: { id: "u-1" } })),
  requireVendor: vi.fn(),
}))
vi.mock("@/lib/serialize", () => ({ serialize: <T,>(v: T) => v }))

import { getCogPricingBenchmarks } from "@/lib/actions/prospective"
import { SKU_WHITESPACE_PATTERN } from "@/lib/divisions/visible-pricing-items"
import { normalizeSku } from "@/lib/contracts/normalize-sku"

function flatten(value: unknown): string {
  if (typeof value === "object" && value !== null && "strings" in value && "values" in value) {
    const { strings, values } = value as { strings: readonly string[]; values: unknown[] }
    return strings.map((s, i) => (i < values.length ? s + flatten(values[i]) : s)).join("")
  }
  if (typeof value === "object" && value !== null && "sql" in value) {
    return (value as Prisma.Sql).sql
  }
  return "?"
}

beforeEach(() => {
  mocks.queryRaw.mockReset()
  mocks.queryRaw.mockResolvedValue([])
})

describe("getCogPricingBenchmarks SKU key", () => {
  it("strips the same whitespace in SQL as normalizeSku does in JS", async () => {
    await getCogPricingBenchmarks({ itemNumbers: ["AR 1234"] })
    const text = flatten(mocks.queryRaw.mock.calls[0][0])
    expect(text).toContain(SKU_WHITESPACE_PATTERN)
    expect(text).not.toContain("[[:space:]]")
  })

  it("passes the JS-normalized keys and matches a COG item number carrying a non-breaking space", async () => {
    mocks.queryRaw.mockResolvedValue([
      { vendorItemNo: "ar 1234　", unitCost: 10, quantity: 2 },
      { vendorItemNo: "AR 1234", unitCost: 20, quantity: 2 },
    ])
    const rows = await getCogPricingBenchmarks({ itemNumbers: ["AR 1234"] })
    const { values } = mocks.queryRaw.mock.calls[0][0] as { values: unknown[] }
    expect(values).toContainEqual(["ar1234"])
    expect(rows).toEqual([{ skuKey: "ar1234", currentPrice: 15, annualQty: 4 }])
  })

  it("the SQL pattern and normalizeSku agree on every non-ASCII space", () => {
    const re = new RegExp(SKU_WHITESPACE_PATTERN, "g")
    for (const ch of [" ", " ", " ", " ", " ", " ", " ", " ", "　", "﻿"]) {
      const raw = `Ab${ch}12`
      expect(raw.replace(re, "").toLowerCase()).toBe(normalizeSku(raw))
    }
  })
})
