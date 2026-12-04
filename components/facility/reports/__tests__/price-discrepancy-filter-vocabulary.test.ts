import { describe, it, expect } from "vitest"
import {
  DISCREPANCY_TYPE_LABEL,
  DISCREPANCY_TYPE_OPTIONS,
  V0_BAND_LABEL,
  bandBadge,
  classifyDiscrepancy,
  discrepancyTypeFilterValue,
  getTypeBadge,
  varianceBandFilterValue,
  type PriceDiscrepancy,
} from "@/components/facility/reports/price-discrepancy-table"
import type { CogVarianceBand } from "@/lib/contracts/cog-variance-band"

function badgeText(element: { props: unknown }): unknown {
  return (element.props as { children?: unknown }).children
}

function discrepancy(
  invoicePrice: number,
  contractPrice: number | null,
  priceDiscrepancyReason: PriceDiscrepancy["priceDiscrepancyReason"] = null,
): PriceDiscrepancy {
  return {
    id: "r-1",
    invoiceId: "",
    invoiceNumber: "PO-1",
    vendorName: "Arthrex",
    vendorId: "v-1",
    itemDescription: "Screw",
    vendorItemNo: "SKU-1",
    invoicePrice,
    contractPrice,
    variancePercent: null,
    quantity: 1,
    totalLineCost: invoicePrice,
    varianceBand: null,
    uomMismatch: priceDiscrepancyReason === "uom_mismatch",
    priceDiscrepancyReason,
  }
}

const ALL_TYPES = Object.keys(DISCREPANCY_TYPE_LABEL) as Array<
  keyof typeof DISCREPANCY_TYPE_LABEL
>
const ALL_BANDS = Object.keys(V0_BAND_LABEL) as CogVarianceBand[]

describe("Type column — filter options match the cells", () => {
  it("the accessor emits exactly the string the cell prints", () => {
    for (const type of ALL_TYPES) {
      expect(discrepancyTypeFilterValue({ _type: type })).toBe(
        badgeText(getTypeBadge(type)),
      )
    }
  })

  it("never offers a raw enum as a filter option", () => {
    for (const type of ALL_TYPES) {
      const option = discrepancyTypeFilterValue({ _type: type })
      expect(option).not.toBe(type)
      expect(option).not.toMatch(/_/)
    }
  })
})

describe("Severity column — filter options match the cells", () => {
  it("the accessor emits exactly the string the cell prints", () => {
    for (const band of ALL_BANDS) {
      expect(varianceBandFilterValue({ _band: band })).toBe(
        badgeText(bandBadge(band)),
      )
    }
  })

  it("never offers a raw enum as a filter option", () => {
    for (const band of ALL_BANDS) {
      const option = varianceBandFilterValue({ _band: band })
      expect(option).not.toBe(band)
      expect(option).not.toMatch(/_/)
    }
  })

  it("off-contract rows contribute no option (SelectFilter drops empties)", () => {
    expect(varianceBandFilterValue({ _band: null })).toBe("")
    expect(badgeText(bandBadge(null))).toBe("—")
  })
})

describe("classifyDiscrepancy", () => {
  it("gives a zero-variance row its own type, not the 'all' sentinel", () => {
    const type = classifyDiscrepancy(discrepancy(100, 100))
    expect(type).toBe("match")
    expect(ALL_TYPES).toContain(type)
    expect(ALL_TYPES).not.toContain("all")
    expect(badgeText(getTypeBadge(type))).toBe("Match")
  })

  it("never counts a unit-mismatch or exceeds-spend row as an over- or undercharge", () => {
    expect(classifyDiscrepancy(discrepancy(1200, 100, "uom_mismatch"))).toBe("needs_review")
    expect(classifyDiscrepancy(discrepancy(10, 100, "uom_mismatch"))).toBe("needs_review")
    expect(classifyDiscrepancy(discrepancy(130, 100, "exceeds_spend"))).toBe("needs_review")
    expect(badgeText(getTypeBadge("needs_review"))).toBe("Needs Review")
  })

  it("classifies the three real directions", () => {
    expect(classifyDiscrepancy(discrepancy(120, 100))).toBe("overcharge")
    expect(classifyDiscrepancy(discrepancy(80, 100))).toBe("undercharge")
    expect(classifyDiscrepancy(discrepancy(80, null))).toBe("no_contract")
  })

  it("every filter-bar option is a type some row can actually carry", () => {
    const reachable = new Set(
      [
        discrepancy(120, 100),
        discrepancy(80, 100),
        discrepancy(100, 100),
        discrepancy(80, null),
        discrepancy(1200, 100, "uom_mismatch"),
      ].map(classifyDiscrepancy),
    )
    expect(reachable.size).toBe(ALL_TYPES.length)
    for (const opt of DISCREPANCY_TYPE_OPTIONS) {
      if (opt.value === "all") continue
      expect(reachable.has(opt.value)).toBe(true)
      expect(opt.label).toBe(DISCREPANCY_TYPE_LABEL[opt.value])
    }
  })

  it("every type it can return has a label and a filter option", () => {
    for (const d of [
      discrepancy(120, 100),
      discrepancy(80, 100),
      discrepancy(100, 100),
      discrepancy(80, null),
    ]) {
      const type = classifyDiscrepancy(d)
      expect(DISCREPANCY_TYPE_LABEL[type]).toBeTruthy()
      expect(discrepancyTypeFilterValue({ _type: type })).toBe(
        DISCREPANCY_TYPE_LABEL[type],
      )
    }
  })
})
