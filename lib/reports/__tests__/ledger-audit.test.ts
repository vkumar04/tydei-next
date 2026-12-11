import { describe, expect, it } from "vitest"
import {
  auditLineDateRange,
  buildLedgerRebateCalcAudit,
  classifyAuditCogLine,
  type AuditCogLine,
} from "@/lib/reports/ledger-audit"
import { carveOutSpendExclusionFrom } from "@/lib/contracts/accrual-spend-filter"
import { inferTypeFromNotes } from "@/lib/reports/infer-type"
import { AUTO_ACCRUAL_PREFIXES } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { contractTypeLabel, termTypeLabel } from "@/lib/reports/labels"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const line = (over: Partial<AuditCogLine>): AuditCogLine => ({
  id: "l",
  poNumber: "PO-1",
  vendorItemNo: "SKU-1",
  inventoryDescription: "Screw",
  transactionDate: d("2026-06-01"),
  extendedPrice: 100,
  contractId: "c-1",
  matchStatus: "on_contract",
  ...over,
})

describe("classifyAuditCogLine", () => {
  it("includes on-contract and price-variance lines matched to this contract", () => {
    expect(classifyAuditCogLine(line({}), "c-1", null).exclusionReason).toBeUndefined()
    expect(
      classifyAuditCogLine(line({ matchStatus: "price_variance" }), "c-1", null)
        .exclusionReason,
    ).toBeUndefined()
  })

  it("excludes carved-out SKUs with normalized matching", () => {
    const carve = carveOutSpendExclusionFrom(
      [{ termType: "carve_out", effectiveStart: null, effectiveEnd: null }],
      ["sku-1"],
    )
    expect(
      classifyAuditCogLine(line({ vendorItemNo: "SKU-1 " }), "c-1", carve)
        .exclusionCategory,
    ).toBe("carve_out")
  })

  it("labels lines matched elsewhere, off contract and not yet matched", () => {
    expect(
      classifyAuditCogLine(line({ contractId: "c-2" }), "c-1", null).exclusionCategory,
    ).toBe("out_of_scope")
    expect(
      classifyAuditCogLine(
        line({ contractId: null, matchStatus: "off_contract_item" }),
        "c-1",
        null,
      ).exclusionCategory,
    ).toBe("off_contract")
    expect(
      classifyAuditCogLine(line({ contractId: null, matchStatus: "pending" }), "c-1", null)
        .exclusionCategory,
    ).toBe("excluded_item")
  })
})

describe("buildLedgerRebateCalcAudit", () => {
  const base = {
    contract: {
      id: "c-1",
      name: "Arthrex",
      vendor: "Arthrex",
      type: "usage",
      effectiveDate: d("2026-01-01"),
      expirationDate: d("2028-12-31"),
    },
    ladderTiers: [
      { tierNumber: 2, tierName: null, spendMin: 500_000, rebateValue: 0.04, rebateType: "percent_of_spend" },
      { tierNumber: 1, tierName: "Base", spendMin: 0, rebateValue: 0.034, rebateType: "percent_of_spend" },
    ],
    carveOut: null,
    asOf: d("2026-07-01"),
  }

  it("uses the open period's tier and payable, and bounds each tier by the next tier's minimum", () => {
    const audit = buildLedgerRebateCalcAudit({
      ...base,
      openPeriod: {
        periodStart: "2026-01-01T00:00:00.000Z",
        periodEnd: "2026-12-31T00:00:00.000Z",
        tierSpend: 120_000,
        currentTier: 1,
        currentPayable: 4_080,
      },
      lines: [line({}), line({ id: "x", contractId: null, matchStatus: "off_contract_item" })],
      rebates: [],
    })
    expect(audit.tiers.map((t) => [t.name, t.maxSpend, t.rebateRate])).toEqual([
      ["Base", 500_000, 3.4],
      ["Tier 2", null, 4],
    ])
    expect(audit.currentTier).toBe("Base")
    expect(audit.calc.totalEligibleSpend).toBe(120_000)
    expect(audit.calc.grossRebate).toBe(4_080)
    expect(audit.lineCounts).toEqual({ included: 1, excluded: 1 })
    expect(audit.calc.detailedFormula).toContain("3.4%")
    expect(audit.calc.detailedFormula).not.toContain("3.4000000000000004")
  })

  it("sums the ledger with the canonical earned, collected and outstanding reducers", () => {
    const audit = buildLedgerRebateCalcAudit({
      ...base,
      openPeriod: null,
      lines: [],
      rebates: [
        {
          id: "r1",
          payPeriodStart: d("2026-01-01"),
          payPeriodEnd: d("2026-03-31"),
          rebateEarned: 1_000,
          rebateCollected: 1_000,
          collectionDate: d("2026-04-10"),
          notes: "[auto-accrual] term:t1",
        },
        {
          id: "r2",
          payPeriodStart: d("2026-04-01"),
          payPeriodEnd: d("2026-06-30"),
          rebateEarned: -200,
          rebateCollected: 0,
          collectionDate: null,
          notes: "[auto-true-up] term:t1",
        },
        {
          id: "r3",
          payPeriodStart: d("2026-07-01"),
          payPeriodEnd: d("2026-09-30"),
          rebateEarned: 5_000,
          rebateCollected: 400,
          collectionDate: d("2026-08-15"),
          notes: "[auto-accrual]",
        },
      ],
    })
    expect(audit.window).toBeNull()
    expect(audit.currentTier).toBe("No open period")
    expect(audit.ledger.earnedToDate).toBe(800)
    expect(audit.ledger.collectedToDate).toBe(1_000)
    expect(audit.ledger.outstanding).toBe(-200)
    expect(audit.ledger.earnedToDate - audit.ledger.collectedToDate).toBe(
      audit.ledger.outstanding,
    )
    expect(audit.ledger.rows.map((r) => r.closed)).toEqual([false, true, true])
  })
})

describe("inferTypeFromNotes", () => {
  it("recognizes every engine accrual prefix, including carve-out rows", () => {
    for (const prefix of AUTO_ACCRUAL_PREFIXES) {
      expect(inferTypeFromNotes(`${prefix} x`).fallbackType).not.toBe("manual")
    }
    expect(inferTypeFromNotes("[auto-carve-out-accrual] term:abc").fallbackType).toBe(
      "carve_out",
    )
    expect(inferTypeFromNotes("[auto-carve-out-accrual] term:abc").termId).toBe("abc")
    expect(inferTypeFromNotes("Rebate earned (manual): $10").fallbackType).toBe("manual")
    expect(inferTypeFromNotes(null).fallbackType).toBe("manual")
  })
})

describe("report labels", () => {
  it("maps enums to readable labels", () => {
    expect(contractTypeLabel("tie_in")).toBe("Tie-In")
    expect(contractTypeLabel("pricing_only")).toBe("Pricing Only")
    expect(termTypeLabel("carve_out")).toBe("Carve Out")
    expect(termTypeLabel("manual")).toBe("Manual entries")
    expect(contractTypeLabel("mystery_type")).toBe("Mystery type")
  })
})

describe("audit line scope and window", () => {
  it("labels a counted vendor's row outside the term categories as out of category scope", () => {
    const result = classifyAuditCogLine(
      line({ contractId: null, matchStatus: "off_contract_item", vendorId: "v-1", category: "Spine" }),
      "c-1",
      null,
      { vendorIds: ["v-1"], categories: new Set(["Sports Medicine"]) },
    )
    expect(result.exclusionReason).toBe("Outside the contract's category scope")
    expect(result.exclusionCategory).toBe("out_of_scope")
  })

  it("still includes an unmatched in-category row of a counted vendor", () => {
    const result = classifyAuditCogLine(
      line({ contractId: null, matchStatus: "off_contract_item", vendorId: "v-1", category: "Sports Medicine" }),
      "c-1",
      null,
      { vendorIds: ["v-1"], categories: new Set(["Sports Medicine"]) },
    )
    expect(result.exclusionReason).toBeUndefined()
  })

  it("ends the line window at today when the open period runs past it", () => {
    const asOf = new Date("2026-12-11T14:00:00Z")
    const range = auditLineDateRange({
      openPeriod: { periodStart: "2026-01-01", periodEnd: "2026-12-31" },
      effectiveDate: d("2024-01-01"),
      expirationDate: d("2028-12-31"),
      asOf,
    })
    expect(range.gte).toEqual(d("2026-01-01"))
    expect(range.lte).toEqual(asOf)
  })

  it("keeps the whole last day of a period that already ended", () => {
    const range = auditLineDateRange({
      openPeriod: null,
      effectiveDate: d("2024-01-01"),
      expirationDate: d("2025-12-31"),
      asOf: new Date("2026-12-11T14:00:00Z"),
    })
    expect(range.lte).toEqual(new Date("2025-12-31T23:59:59.999Z"))
  })
})
