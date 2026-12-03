import { describe, expect, it } from "vitest"
import { completeMonthWindow } from "@/lib/cog/analytics"
import { cogRowPriceDiscrepancyReason } from "@/lib/cog/savings"
import { rematchSummaryMessage } from "@/lib/cog/rematch-summary"
import { formatSignedPercent } from "@/lib/formatting"
import { contractUpdatePayload } from "@/lib/contracts/contract-update-payload"

describe("completeMonthWindow", () => {
  it("covers the six complete months before the current one", () => {
    const w = completeMonthWindow(new Date("2026-12-03T15:00:00Z"), 6)
    expect(w.monthKeys).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ])
    expect(w.start.toISOString()).toBe("2026-06-01T00:00:00.000Z")
    expect(w.endExclusive.toISOString()).toBe("2026-12-01T00:00:00.000Z")
    expect(w.partialMonthKey).toBe("2026-12")
  })

  it("crosses a year boundary", () => {
    const w = completeMonthWindow(new Date("2027-02-10T00:00:00Z"), 3)
    expect(w.monthKeys).toEqual(["2026-11", "2026-12", "2027-01"])
  })
})

describe("cogRowPriceDiscrepancyReason", () => {
  it("uses the stored reason first", () => {
    expect(
      cogRowPriceDiscrepancyReason({
        savingsAmount: null,
        savingsSuppressedReason: "exceeds_spend",
        uomMismatch: false,
      }),
    ).toBe("exceeds_spend")
  })

  it("falls back to the uomMismatch flag when no reason was stored", () => {
    expect(
      cogRowPriceDiscrepancyReason({
        savingsAmount: null,
        savingsSuppressedReason: null,
        uomMismatch: true,
      }),
    ).toBe("uom_mismatch")
  })

  it("is null when savings were computed", () => {
    expect(
      cogRowPriceDiscrepancyReason({
        savingsAmount: 12,
        savingsSuppressedReason: null,
        uomMismatch: true,
      }),
    ).toBeNull()
  })
})

describe("rematchSummaryMessage", () => {
  it("reports scanned and changed records, not pending deltas", () => {
    expect(
      rematchSummaryMessage({
        vendorsProcessed: 3,
        recordsScanned: 1200,
        recordsChanged: 1,
        onContract: 50,
        priceVariance: 0,
        offContract: 10,
        outOfScope: 0,
        unknownVendor: 0,
        pending: 0,
      }),
    ).toBe(
      "Re-matched 1,200 records across 3 contracted vendors; 1 record changed. All COG records now: 50 on contract, 10 off contract.",
    )
  })
})

describe("formatSignedPercent", () => {
  it("never shows negative zero", () => {
    expect(formatSignedPercent(-0.04)).toBe("0.0%")
    expect(formatSignedPercent(-0)).toBe("0.0%")
  })

  it("signs non-zero values", () => {
    expect(formatSignedPercent(3.4000000000000004)).toBe("+3.4%")
    expect(formatSignedPercent(-12.345)).toBe("-12.3%")
  })
})

describe("contractUpdatePayload", () => {
  it("drops the derived metrics so a save never overwrites them", () => {
    expect(
      contractUpdatePayload({
        name: "A",
        complianceRate: 10,
        currentMarketShare: 20,
        marketShareCommitment: 30,
      }),
    ).toEqual({ name: "A", marketShareCommitment: 30 })
  })
})
