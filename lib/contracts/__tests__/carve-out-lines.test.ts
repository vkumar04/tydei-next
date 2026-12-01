import { describe, it, expect } from "vitest"
import { buildCarveOutLines } from "@/lib/contracts/carve-out-lines"
import { calculateCarveOut } from "@/lib/rebates/engine/carve-out"

const row = (
  id: string,
  vendorItemNo: string,
  carveOutPercent: number | null,
  createdAt: string,
) => ({ id, vendorItemNo, carveOutPercent, createdAt: new Date(createdAt) })

describe("buildCarveOutLines", () => {
  it("collapses lines that share a normalized SKU", () => {
    const lines = buildCarveOutLines([
      row("a", "SKU-1", 0.1, "2025-01-01"),
      row("b", "sku-1", 0.1, "2025-01-02"),
      row("c", " SKU-1 ", 0.1, "2025-01-03"),
      row("d", "SKU-2", 0.05, "2025-01-01"),
    ])
    expect(lines).toHaveLength(2)
  })

  it("keeps the most recently created line when duplicates disagree, id breaking ties", () => {
    const lines = buildCarveOutLines([
      row("a", "SKU-1", 0.1, "2025-01-02"),
      row("b", "SKU-1", 0.2, "2025-01-01"),
      row("c", "SKU-2", 0.3, "2025-01-01"),
      row("d", "SKU-2", 0.4, "2025-01-01"),
    ])
    expect(lines.map((l) => [l.referenceNumber, l.rebatePercent])).toEqual([
      ["SKU-1", 0.1],
      ["SKU-2", 0.4],
    ])
  })

  it("skips rows without a carve-out percent or SKU", () => {
    expect(
      buildCarveOutLines([
        row("a", "SKU-1", null, "2025-01-01"),
        row("b", "  ", 0.1, "2025-01-01"),
      ]),
    ).toEqual([])
  })

  it("$1,000 at 10% with a duplicated SKU line earns $100", () => {
    const lines = buildCarveOutLines([
      row("a", "SKU-1", 0.1, "2025-01-01"),
      row("b", "SKU-1", 0.1, "2025-01-02"),
    ])
    const result = calculateCarveOut(
      { type: "CARVE_OUT", lines },
      {
        purchases: [
          {
            referenceNumber: "sku-1",
            productCategory: null,
            quantity: 10,
            unitPrice: 100,
            extendedPrice: 1000,
            purchaseDate: new Date("2025-03-01"),
          },
        ],
        totalSpend: 1000,
        periodLabel: null,
      },
    )
    expect(result.rebateEarned).toBeCloseTo(100, 6)
  })
})
