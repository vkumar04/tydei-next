import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import {
  isRebateAdjustmentRow,
  presentOutstanding,
  rebateOutstanding,
  sumOutstandingRebates,
} from "@/lib/contracts/rebate-outstanding"
import {
  ledgerCollectionStatus,
  ledgerRowOutstanding,
  sumLedgerOutstanding,
  type PeriodRow,
} from "@/lib/contracts/transactions-display"
import { synthesizeAlertsForFacility } from "@/lib/alerts/synthesizer"

const TODAY = new Date("2026-12-01T12:00:00Z")
const ROOT = join(__dirname, "..", "..", "..", "..")
const src = (p: string) => readFileSync(join(ROOT, p), "utf8")

function row(
  id: string,
  rebateEarned: number,
  collected: number | null,
  periodEnd = "2025-12-31",
): PeriodRow {
  return {
    id,
    periodStart: periodEnd.slice(0, 4) + "-01-01",
    periodEnd,
    totalSpend: 0,
    rebateEarned,
    rebateCollected: collected ?? 0,
    tierAchieved: null,
    collectionDate: collected === null ? null : "2026-06-29",
  }
}

const ARTHREX: PeriodRow[] = [
  row("a24-3", 78231.91, null, "2024-12-31"),
  row("a24-2", 52154.61, null, "2024-12-31"),
  row("a25-c", 287408.09, 287408.09),
  row("a25-tu", -128856.78, null),
  row("a25-2", 105700.87, null),
]

const asRebates = (rows: readonly PeriodRow[]) =>
  rows.map((r) => ({
    payPeriodEnd: r.periodEnd,
    rebateEarned: r.rebateEarned,
    collectionDate: r.collectionDate ?? null,
    rebateCollected: r.rebateCollected,
  }))

describe("outstanding is earned minus collected", () => {
  it("nets the negative true-up on the Arthrex ledger", () => {
    const earned = sumEarnedRebatesLifetime(asRebates(ARTHREX), TODAY)
    const collected = sumCollectedRebates(asRebates(ARTHREX))
    expect(Math.round(earned)).toBe(394639)
    expect(Math.round(collected)).toBe(287408)
    expect(Math.round(sumLedgerOutstanding(ARTHREX, TODAY))).toBe(107231)
    expect(sumLedgerOutstanding(ARTHREX, TODAY)).toBeCloseTo(earned - collected, 6)
    expect(sumOutstandingRebates(asRebates(ARTHREX), TODAY)).toBeCloseTo(
      rebateOutstanding(earned, collected),
      6,
    )
  })

  it("the per-row column sums to the summary card", () => {
    const perRow = ARTHREX.reduce((s, r) => s + ledgerRowOutstanding(r, TODAY), 0)
    expect(perRow).toBeCloseTo(sumLedgerOutstanding(ARTHREX, TODAY), 6)
  })

  it("differs from the old sum of clamped rows", () => {
    const clamped = ARTHREX.reduce(
      (s, r) => s + Math.max(r.rebateEarned - (r.collectionDate ? r.rebateCollected : 0), 0),
      0,
    )
    expect(Math.round(clamped)).toBe(236087)
    expect(Math.round(sumLedgerOutstanding(ARTHREX, TODAY))).not.toBe(236087)
  })

  it("future rows are not earned and add nothing", () => {
    const rows = [...ARTHREX, row("future", 5000, null, "2027-12-31")]
    expect(sumLedgerOutstanding(rows, TODAY)).toBeCloseTo(
      sumLedgerOutstanding(ARTHREX, TODAY),
      6,
    )
  })
})

describe("negative true-up rows", () => {
  const trueUp = ARTHREX[3]!

  it("show their own negative outstanding", () => {
    expect(ledgerRowOutstanding(trueUp, TODAY)).toBeCloseTo(-128856.78, 2)
  })

  it("are labeled Adjustment, never Overdue or Pending", () => {
    expect(isRebateAdjustmentRow(asRebates([trueUp])[0]!)).toBe(true)
    expect(ledgerCollectionStatus(trueUp, TODAY)).toBe("adjustment")
    expect(ledgerCollectionStatus(trueUp, new Date("2030-01-01"))).toBe("adjustment")
  })

  it("positive closed uncollected rows stay Overdue and collected rows Collected", () => {
    expect(ledgerCollectionStatus(ARTHREX[4]!, TODAY)).toBe("overdue")
    expect(ledgerCollectionStatus(ARTHREX[2]!, TODAY)).toBe("collected")
  })
})

describe("rebate_due alert nets true-ups", () => {
  const base = {
    facilityId: "f1",
    now: TODAY,
    cogRecords: [],
    contracts: [],
    existingAlerts: [],
  }
  const synthRow = (id: string, contractId: string, earned: number) => ({
    id,
    contractId,
    contractName: contractId,
    vendorId: "v1",
    vendorName: "Vendor",
    payPeriodStart: new Date("2025-01-01"),
    payPeriodEnd: new Date("2025-12-31"),
    rebateEarned: earned,
    rebateCollected: 0,
    collectionDate: null,
  })

  it("alerts for the net outstanding amount", () => {
    const { toCreate } = synthesizeAlertsForFacility({
      ...base,
      rebates: [synthRow("r1", "c1", 236087), synthRow("r2", "c1", -128856)],
    })
    const due = toCreate.filter((a) => a.alertType === "rebate_due")
    expect(due).toHaveLength(1)
    expect(Math.round(Number((due[0]!.metadata as { amount: number }).amount))).toBe(107231)
  })

  it("does not alert when the true-up nets the contract to zero or below", () => {
    const { toCreate } = synthesizeAlertsForFacility({
      ...base,
      rebates: [synthRow("r1", "c2", 1000), synthRow("r2", "c2", -1500)],
    })
    expect(toCreate.filter((a) => a.alertType === "rebate_due")).toHaveLength(0)
  })
})

describe("every outstanding surface routes through the canonical helper", () => {
  it("transactions tab", () => {
    const s = src("components/contracts/contract-transactions.tsx")
    expect(s).toContain("sumLedgerOutstanding(rows)")
    expect(s).toContain("ledgerRowOutstanding(row)")
    expect(s).not.toMatch(/Math\.max\(\s*r(ow)?\.rebateEarned/)
  })

  it("log collected dialog", () => {
    expect(src("components/contracts/transactions/_transaction-dialog.tsx")).toContain(
      "ledgerRowOutstanding(r)",
    )
  })

  it.each([
    "lib/actions/vendor-reports.ts",
    "lib/pdf/rebate-report.ts",
    "lib/actions/contracts/list.ts",
    "lib/reports/report-data-core.ts",
  ])("%s computes outstanding from rows with sumOutstandingRebates", (p) => {
    const s = src(p)
    expect(s).toContain("sumOutstandingRebates(")
    expect(s).not.toContain("rebateOutstanding(")
  })

  it.each([
    ["components/contracts/contracts-compare-tab.tsx", "c.rebateOutstanding"],
    ["lib/contracts/compare-cards.ts", "metrics?.rebateOutstanding"],
    ["components/facility/reports/reports-per-type-tab.tsx", "c.rebateOutstandingCanonical"],
    ["components/vendor/reports/hub/vendor-reports-per-type-tab.tsx", "c.rebateOutstandingCanonical"],
  ])("%s displays the server's canonical outstanding", (p, field) => {
    const s = src(p)
    expect(s).toContain(field)
    expect(s).not.toContain("rebateOutstanding(")
  })
})

describe("rows whose period has not ended stay out of earned and collected", () => {
  const ledger: PeriodRow[] = [
    { ...row("q3", 200, null, "2026-09-30"), periodStart: "2026-07-01" },
    { ...row("q4-c", 300, 300, "2026-12-31"), periodStart: "2026-10-01" },
    { ...row("q4-r", 150, null, "2026-12-31"), periodStart: "2026-10-01" },
  ]

  it("totals $200 due, not a $100 credit", () => {
    expect(sumLedgerOutstanding(ledger, TODAY)).toBeCloseTo(200, 6)
    expect(sumOutstandingRebates(asRebates(ledger), TODAY)).toBeCloseTo(200, 6)
    expect(presentOutstanding(sumLedgerOutstanding(ledger, TODAY))).toEqual({
      kind: "due",
      label: "Outstanding",
      magnitude: 200,
    })
  })

  it("the rows sum to the total", () => {
    const perRow = ledger.map((r) => ledgerRowOutstanding(r, TODAY))
    expect(perRow).toEqual([200, 0, 0])
    expect(perRow.reduce((a, b) => a + b, 0)).toBeCloseTo(sumLedgerOutstanding(ledger, TODAY), 6)
  })

  it("counts the Q4 collection once Q4 has ended", () => {
    const after = new Date("2027-01-15T12:00:00Z")
    expect(sumLedgerOutstanding(ledger, after)).toBeCloseTo(200 + 300 + 150 - 300, 6)
  })

  it("the rebate_due alert raises for $200", () => {
    const { toCreate } = synthesizeAlertsForFacility({
      facilityId: "f1",
      now: TODAY,
      cogRecords: [],
      contracts: [],
      existingAlerts: [],
      rebates: ledger.map((r) => ({
        id: r.id,
        contractId: "c-open",
        contractName: "c-open",
        vendorId: "v1",
        vendorName: "Vendor",
        payPeriodStart: new Date(r.periodStart),
        payPeriodEnd: new Date(r.periodEnd),
        rebateEarned: r.rebateEarned,
        rebateCollected: r.rebateCollected,
        collectionDate: r.collectionDate ? new Date(r.collectionDate) : null,
      })),
    })
    const due = toCreate.filter((a) => a.alertType === "rebate_due")
    expect(due).toHaveLength(1)
    expect(Number((due[0]!.metadata as { amount: number }).amount)).toBeCloseTo(200, 6)
    expect((due[0]!.metadata as { period: string }).period).toBe("2026-07-01..2026-09-30")
  })
})

describe("rebate_due gates on canonical outstanding, not on an uncollected row", () => {
  const collectedRow = (id: string, earned: number, collected: number) => ({
    id,
    contractId: "c-paid",
    contractName: "c-paid",
    vendorId: "v1",
    vendorName: "Vendor",
    payPeriodStart: new Date("2025-01-01"),
    payPeriodEnd: new Date("2025-12-31"),
    rebateEarned: earned,
    rebateCollected: collected,
    collectionDate: new Date("2026-03-01"),
  })
  const synth = (rebates: ReturnType<typeof collectedRow>[]) =>
    synthesizeAlertsForFacility({
      facilityId: "f1",
      now: TODAY,
      cogRecords: [],
      contracts: [],
      existingAlerts: [],
      rebates,
    }).toCreate.filter((a) => a.alertType === "rebate_due")

  it("earned $4,000 with $2,500 collected and every row marked collected raises $1,500", () => {
    const due = synth([collectedRow("r1", 4000, 2500)])
    expect(due).toHaveLength(1)
    expect(Number((due[0]!.metadata as { amount: number }).amount)).toBe(1500)
  })

  it("nets across collected rows", () => {
    const due = synth([collectedRow("r1", 2000, 2000), collectedRow("r2", 2000, 500)])
    expect(due).toHaveLength(1)
    expect(Number((due[0]!.metadata as { amount: number }).amount)).toBe(1500)
  })

  it("fully collected contracts raise nothing", () => {
    expect(synth([collectedRow("r1", 4000, 4000)])).toHaveLength(0)
  })

  it("the persisted read does not require an uncollected row", () => {
    expect(src("lib/alerts/synthesize-persist.ts")).not.toMatch(
      /rebates:\s*\{\s*some:\s*\{\s*collectionDate:\s*null/,
    )
    expect(src("lib/alerts/synthesizer.ts")).not.toContain("p.collectionDate === null")
  })
})

describe("outstanding displays never show a raw negative", () => {
  it.each([
    "components/contracts/contracts-compare-tab.tsx",
    "components/facility/reports/reports-per-type-tab.tsx",
    "components/vendor/reports/hub/vendor-reports-per-type-tab.tsx",
  ])("%s renders through OutstandingAmount", (p) => {
    const s = src(p)
    expect(s).toContain("<OutstandingAmount")
    expect(s).not.toContain("formatCurrency(uncollected)")
    expect(s).not.toContain("formatCurrency(outstanding)")
  })

  it("OutstandingAmount presents through presentOutstanding", () => {
    expect(src("components/contracts/outstanding-amount.tsx")).toContain("presentOutstanding(amount)")
  })

  it("the vendor rebate statement splits a credit into its own column", () => {
    const s = src("components/vendor/reports-client.tsx")
    expect(s).toContain("presentOutstanding(r.outstanding)")
    expect(s).toContain('label: "Credit (overpaid)"')
    expect(s).not.toMatch(/key:\s*"outstanding",/)
  })
})
