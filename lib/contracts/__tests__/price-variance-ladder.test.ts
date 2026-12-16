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
import { SEVERITY_META } from "@/components/facility/reports/price-variance-dashboard"
import { readFileSync } from "node:fs"
import path from "node:path"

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

const SURFACES = [
  { pct: 0, match: "on_contract", severity: "acceptable", compliant: true, report: "minor", table: "at_contract", tone: "muted" },
  { pct: 0.4, match: "on_contract", severity: "acceptable", compliant: true, report: "minor", table: "at_contract", tone: "muted" },
  { pct: 0.6, match: "on_contract", severity: "acceptable", compliant: true, report: "minor", table: "minor_overcharge", tone: "muted" },
  { pct: 1.5, match: "on_contract", severity: "acceptable", compliant: true, report: "minor", table: "minor_overcharge", tone: "muted" },
  { pct: 2, match: "on_contract", severity: "acceptable", compliant: true, report: "moderate", table: "minor_overcharge", tone: "amber" },
  { pct: 2.01, match: "price_variance", severity: "warning", compliant: true, report: "moderate", table: "minor_overcharge", tone: "amber" },
  { pct: 5, match: "price_variance", severity: "warning", compliant: true, report: "moderate", table: "minor_overcharge", tone: "amber" },
  { pct: 5.01, match: "price_variance", severity: "critical", compliant: false, report: "moderate", table: "significant_overcharge", tone: "amber" },
  { pct: 9.99, match: "price_variance", severity: "critical", compliant: false, report: "moderate", table: "significant_overcharge", tone: "amber" },
  { pct: 10, match: "price_variance", severity: "critical", compliant: false, report: "major", table: "significant_overcharge", tone: "red" },
  { pct: 12, match: "price_variance", severity: "critical", compliant: false, report: "major", table: "significant_overcharge", tone: "red" },
] as const

describe("each surface keeps its own pre-Dec-1 price-variance threshold", () => {
  it("names each surface's numbers", () => {
    expect(PRICE_VARIANCE_THRESHOLD).toBe(2)
    expect(PRICE_VARIANCE_REVIEW_PCT).toBe(2)
    expect(PRICE_VARIANCE_VIOLATION_PCT).toBe(5)
    expect(PRICE_VARIANCE_TOLERANCE).toBe(0.05)
  })

  it.each(SURFACES)("$pct%", (row) => {
    expect(matchVariance(row.pct)).toBe(row.match)
    expect(matchVariance(-row.pct)).toBe(row.match)

    expect(severityFor(row.pct)).toBe(row.severity)
    const [po] = enrichPOLines({
      lines: [{ id: "l", vendorItemNo: "SKU-1", unitPrice: 100 * (1 + row.pct / 100), quantity: 1 }],
      pricingItems: [{ vendorItemNo: "SKU-1", unitPrice: 100 }],
    })
    expect(po.severity).toBe(row.severity)

    const compliance = complianceFromMatchStatus({
      matchStatus: "price_variance",
      variancePercent: row.pct,
      uomMismatch: false,
      vendorHasContract: true,
      skuOnContract: true,
    })
    expect(compliance?.compliant).toBe(row.compliant)

    expect(bandOf(row.pct)).toBe(row.report)
    expect(bandOf(-row.pct)).toBe(row.report)

    expect(cogPriceVarianceBand(100 * (1 + row.pct / 100), 100).band).toBe(row.table)

    expect(cogVarianceTone(row.pct)).toContain(row.tone)
    expect(cogVarianceTone(-row.pct)).toContain(row.tone)
  })

  it("splits discounts from overcharges in the discrepancy table at 0.5% and 5%", () => {
    expect(cogPriceVarianceBand(99.6, 100).band).toBe("at_contract")
    expect(cogPriceVarianceBand(99, 100).band).toBe("minor_discount")
    expect(cogPriceVarianceBand(95, 100).band).toBe("significant_discount")
  })

  it("never treats a discount as a compliance violation, however large", () => {
    expect(
      complianceFromMatchStatus({
        matchStatus: "price_variance",
        variancePercent: -12,
        uomMismatch: false,
        vendorHasContract: true,
        skuOnContract: true,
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
        skuOnContract: true,
      }),
    ).toEqual({ compliant: false, reasons: ["uom_review"] })
  })

  it("labels the discrepancy-table bands with the v0 names", () => {
    expect(V0_BAND_LABEL).toEqual({
      significant_overcharge: "Significant overcharge",
      minor_overcharge: "Minor overcharge",
      at_contract: "At contract",
      minor_discount: "Minor discount",
      significant_discount: "Significant discount",
    })
  })

  it("labels the report's severity bands 2/10", () => {
    expect(SEVERITY_META.major.label).toBe("Major (≥10%)")
    expect(SEVERITY_META.moderate.label).toBe("Moderate (2–10%)")
    expect(SEVERITY_META.minor.label).toBe("Minor (<2%)")
  })

  it("vendor purchase leakage flags a price variance at or over the violation constant, as before Dec 1", () => {
    const src = readFileSync(
      path.resolve(__dirname, "../../actions/analytics/vendor-purchase-leakage.ts"),
      "utf8",
    )
    expect(src).not.toMatch(/>=\s*0\.05|variance_pct\s*[<>]=?\s*-?5\b/)
    expect(src.match(/>= \$\{PRICE_VARIANCE_VIOLATION_PCT \/ 100\}/g)).toHaveLength(2)
  })
})
