import { describe, it, expect } from "vitest"
import {
  PRICE_VARIANCE_REVIEW_PCT,
  PRICE_VARIANCE_VIOLATION_PCT,
  severityFor,
} from "@/lib/contracts/price-variance"
import { PRICE_VARIANCE_THRESHOLD, matchCOGRecordToContract } from "@/lib/contracts/match"
import { PRICE_VARIANCE_TOLERANCE, complianceFromMatchStatus } from "@/lib/contracts/compliance"
import { enrichPOLines } from "@/lib/contracts/po-enrichment"
import { cogPriceVarianceBand } from "@/lib/contracts/cog-variance-band"
import { PRICE_VARIANCE_SEVERITY_BAND_WHERE } from "@/lib/reports/price-variance-bands"
import { cogVarianceTone } from "@/components/facility/cog/cog-columns"
import { V0_BAND_LABEL } from "@/components/facility/reports/price-discrepancy-table"
import { matchesWhere } from "@/tests/helpers/match-where"

const LADDER = [
  { pct: 0, severity: "acceptable" },
  { pct: 1.5, severity: "acceptable" },
  { pct: 2, severity: "acceptable" },
  { pct: 2.01, severity: "warning" },
  { pct: 4, severity: "warning" },
  { pct: 5, severity: "warning" },
  { pct: 5.01, severity: "critical" },
  { pct: 12, severity: "critical" },
] as const

function matchVariance(pct: number) {
  return matchCOGRecordToContract(
    {
      facilityId: "f",
      vendorId: "v",
      vendorName: "V",
      vendorItemNo: "SKU-1",
      unitCost: 100 * (1 + pct / 100),
      quantity: 1,
      transactionDate: new Date("2026-06-01T00:00:00Z"),
    },
    [
      {
        id: "c",
        vendorId: "v",
        status: "active",
        effectiveDate: new Date("2026-01-01T00:00:00Z"),
        expirationDate: new Date("2027-01-01T00:00:00Z"),
        facilityIds: ["f"],
        pricingItems: [{ vendorItemNo: "SKU-1", unitPrice: 100, listPrice: null }],
      },
    ],
  ).status
}

function bandOf(pct: number): string | null {
  const row = { variancePercent: pct }
  const hit = (Object.keys(PRICE_VARIANCE_SEVERITY_BAND_WHERE) as Array<
    keyof typeof PRICE_VARIANCE_SEVERITY_BAND_WHERE
  >).filter((k) => matchesWhere(row, PRICE_VARIANCE_SEVERITY_BAND_WHERE[k]))
  expect(hit.length).toBeLessThanOrEqual(1)
  return hit[0] ?? null
}

describe("one price-variance ladder: ≤2% ok, 2–5% review, >5% violation", () => {
  it("names the two thresholds once", () => {
    expect(PRICE_VARIANCE_REVIEW_PCT).toBe(2)
    expect(PRICE_VARIANCE_VIOLATION_PCT).toBe(5)
    expect(PRICE_VARIANCE_THRESHOLD).toBe(PRICE_VARIANCE_REVIEW_PCT)
    expect(PRICE_VARIANCE_TOLERANCE * 100).toBeCloseTo(PRICE_VARIANCE_VIOLATION_PCT, 10)
  })

  it.each(LADDER)("$pct% is $severity on every surface", ({ pct, severity }) => {
    expect(severityFor(pct)).toBe(severity)

    expect(matchVariance(pct)).toBe(severity === "acceptable" ? "on_contract" : "price_variance")
    expect(matchVariance(-pct)).toBe(severity === "acceptable" ? "on_contract" : "price_variance")

    const [po] = enrichPOLines({
      lines: [{ id: "l", vendorItemNo: "SKU-1", unitPrice: 100 * (1 + pct / 100), quantity: 1 }],
      pricingItems: [{ vendorItemNo: "SKU-1", unitPrice: 100 }],
    })
    expect(po.severity).toBe(severity)

    const compliance = complianceFromMatchStatus({
      matchStatus: "price_variance",
      variancePercent: pct,
      uomMismatch: false,
      vendorHasContract: true,
    })
    expect(compliance?.compliant).toBe(severity !== "critical")

    const expectedBand = { acceptable: "minor", warning: "moderate", critical: "major" }[severity]
    expect(bandOf(pct)).toBe(expectedBand)
    expect(bandOf(-pct)).toBe(expectedBand)

    const tableBand = cogPriceVarianceBand(100 * (1 + pct / 100), 100).band
    expect(tableBand).toBe(
      { acceptable: "at_contract", warning: "minor_overcharge", critical: "significant_overcharge" }[severity],
    )

    const tone = cogVarianceTone(pct)
    expect(tone).toContain(
      { acceptable: "muted", warning: "amber", critical: "red" }[severity],
    )
  })

  it("never treats a discount as a compliance violation, however large", () => {
    expect(
      complianceFromMatchStatus({
        matchStatus: "price_variance",
        variancePercent: -12,
        uomMismatch: false,
        vendorHasContract: true,
      }),
    ).toEqual({ compliant: true, reasons: [] })
  })

  it("holds a unit-of-measure mismatch for review rather than calling it an overcharge", () => {
    expect(
      complianceFromMatchStatus({
        matchStatus: "price_variance",
        variancePercent: 900,
        uomMismatch: true,
        vendorHasContract: true,
      }),
    ).toEqual({ compliant: false, reasons: ["uom_review"] })
  })

  it("labels the discrepancy-table bands with the same two numbers", () => {
    expect(V0_BAND_LABEL.at_contract).toContain("2%")
    expect(V0_BAND_LABEL.minor_overcharge).toContain("2–5%")
    expect(V0_BAND_LABEL.significant_overcharge).toContain("5%")
    expect(V0_BAND_LABEL.significant_overcharge).toMatch(/Violation/)
    expect(V0_BAND_LABEL.minor_overcharge).toMatch(/Review/)
  })
})
