import { describe, it, expect, vi } from "vitest"
import { matchesWhere } from "@/tests/helpers/match-where"

const data = vi.hoisted(() => ({
  contracts: [
    { id: "c-recon", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d-recon" },
    { id: "c-instr", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: "d-instr" },
    { id: "c-shared", vendorId: "v1", additionalVendorIds: [], vendorDivisionId: null },
  ],
  pricing: [
    { contractId: "c-recon", vendorItemNo: "KNEE-1" },
    { contractId: "c-instr", vendorItemNo: "DRILL-1" },
    { contractId: "c-instr", vendorItemNo: "BOTH-1" },
    { contractId: "c-recon", vendorItemNo: "both-1" },
    { contractId: "c-shared", vendorItemNo: "GLOVE-1" },
  ],
}))

vi.mock("@/lib/db", () => ({
  prisma: {
    contractPricing: {
      findMany: vi.fn(async ({ where }: { where: { OR: { vendorItemNo: { equals: string } }[] } }) => {
        const skus = where.OR.map((o) => o.vendorItemNo.equals.toLowerCase())
        return data.pricing.filter((p) => skus.includes(p.vendorItemNo.toLowerCase()))
      }),
    },
    contract: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        data.contracts.filter((c) => matchesWhere(c, where)).map((c) => ({ id: c.id })),
      ),
    },
  },
}))

import { filterPricingItemsToVisibleContracts } from "@/lib/divisions/visible-pricing-items"

const rows = ["KNEE-1", "DRILL-1", "Both-1", "GLOVE-1", "CATALOG-ONLY"].map((vendorItemNo) => ({
  vendorItemNo,
}))
const skus = (r: { vendorItemNo: string }[]) => r.map((x) => x.vendorItemNo)

describe("filterPricingItemsToVisibleContracts", () => {
  it("returns every row for unrestricted callers", async () => {
    expect(await filterPricingItemsToVisibleContracts(rows, "v1", undefined)).toBe(rows)
  })

  it("hides items priced only on another division's contract", async () => {
    expect(skus(await filterPricingItemsToVisibleContracts(rows, "v1", ["d-recon"]))).toEqual([
      "KNEE-1",
      "Both-1",
      "GLOVE-1",
      "CATALOG-ONLY",
    ])
  })

  it("a caller with no divisions keeps division-less and uncontracted items only", async () => {
    expect(skus(await filterPricingItemsToVisibleContracts(rows, "v1", []))).toEqual([
      "GLOVE-1",
      "CATALOG-ONLY",
    ])
  })
})
