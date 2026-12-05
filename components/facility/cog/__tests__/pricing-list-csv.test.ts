import { describe, expect, it } from "vitest"
import { buildPricingListCsv } from "@/components/facility/cog/pricing-list-csv"
import type { UnifiedPricingRow } from "@/lib/actions/pricing-files"

function row(over: Partial<UnifiedPricingRow>): UnifiedPricingRow {
  return {
    id: "p1",
    source: "file",
    vendorItemNo: "STK-TKS-001",
    productDescription: "Total knee system",
    vendor: { id: "v1", name: "Stryker" },
    category: "Joint Replacement",
    listPrice: "5200",
    contractPrice: "4500.1",
    carveOutPercent: null,
    contractId: null,
    contractName: null,
    ...over,
  }
}

describe("Pricing List export", () => {
  it("writes one row per item with cents and a header", () => {
    const csv = buildPricingListCsv([
      row({}),
      row({
        id: "p2",
        source: "contract",
        carveOutPercent: "0.035",
        contractName: "Stryker Joint",
      }),
    ])
    const lines = csv.split("\n")
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe(
      '"Vendor Item #","Description","Vendor","Category","List Price","Contract Price","Carve-Out %","Source","Contract"',
    )
    expect(lines[1]).toContain('"5200.00","4500.10","","File",""')
    expect(lines[2]).toContain('"3.5","Contract","Stryker Joint"')
  })

  it("neutralizes a description that starts like a formula", () => {
    const csv = buildPricingListCsv([row({ productDescription: "=cmd()" })])
    expect(csv.split("\n")[1]).toContain(`"'=cmd()"`)
  })
})
