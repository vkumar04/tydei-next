import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Prisma } from "@/lib/generated/prisma/client"

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }))

vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: queryRaw } }))
vi.mock("@/lib/divisions/caller-divisions", () => ({
  requireVendorDivisionScope: vi.fn().mockResolvedValue({
    vendor: { id: "v-1" },
    divisionIds: undefined,
  }),
}))

import { getVendorPurchaseLeakage } from "@/lib/actions/analytics/vendor-purchase-leakage"

function sqlTexts(): string[] {
  return queryRaw.mock.calls.map((call) => {
    const [first] = call as [TemplateStringsArray | Prisma.Sql]
    return "strings" in first ? first.strings.join("?") : first.join("?")
  })
}

beforeEach(() => {
  queryRaw.mockReset()
  queryRaw.mockResolvedValue([])
  vi.spyOn(console, "info").mockImplementation(() => {})
})

describe("getVendorPurchaseLeakage SQL", () => {
  it("flags a variance at exactly the violation threshold, as before Dec 1", async () => {
    await getVendorPurchaseLeakage({ fromDate: "2026-01-01", toDate: "2026-12-11" })
    const texts = sqlTexts()
    expect(texts).toHaveLength(2)
    for (const text of texts) {
      expect(text).toMatch(/NULLIF\(match\.unit_price, 0\)\)\s*>=\s*\?/)
      expect(text).not.toMatch(/NULLIF\(match\.unit_price, 0\)\)\s*>\s*\?/)
    }
  })

  it("joins pricing on the raw SKU so the contract_pricing index is used", async () => {
    await getVendorPurchaseLeakage({ fromDate: "2026-01-01", toDate: "2026-12-11" })
    for (const text of sqlTexts()) {
      expect(text).toMatch(/cp\."vendorItemNo" = cog\.(vendor_item_no|"vendorItemNo")/)
      expect(text).not.toContain("regexp_replace")
    }
  })

  it("picks the contract price in a fixed order", async () => {
    await getVendorPurchaseLeakage({ fromDate: "2026-01-01", toDate: "2026-12-11" })
    for (const text of sqlTexts()) {
      expect(text).toContain(`ORDER BY cp."effectiveDate" DESC NULLS LAST, cp.id ASC`)
    }
  })
})
