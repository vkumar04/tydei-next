import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import { sumEarnedRebatesLifetime } from "@/lib/contracts/rebate-earned-filter"
import {
  isRebateAdjustmentRow,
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
    "components/contracts/contracts-compare-tab.tsx",
    "lib/contracts/compare-cards.ts",
    "components/facility/reports/reports-per-type-tab.tsx",
    "components/vendor/reports/hub/vendor-reports-per-type-tab.tsx",
    "lib/actions/vendor-reports.ts",
    "lib/pdf/rebate-report.ts",
  ])("%s", (p) => {
    expect(src(p)).toContain("rebateOutstanding(")
  })
})
