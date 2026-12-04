import { describe, it, expect } from "vitest"
import {
  bucketRebatesByTypeInWindow,
  type RebateRowForBucket,
} from "@/lib/reports/infer-type"
import {
  buildReportDataRows,
  reportEarnedWindow,
  type ReportDataContract,
} from "@/lib/reports/report-data-core"

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const termTypeById = new Map([
  ["termspend1", "spend_rebate"],
  ["termvol1", "volume_rebate"],
])

type Row = RebateRowForBucket & { payPeriodEnd: Date }

function rebate(
  contractId: string,
  end: string,
  earned: number,
  collected: number,
  collectedOn: string | null,
  notes: string | null,
): Row {
  return {
    contractId,
    payPeriodEnd: d(end),
    rebateEarned: earned,
    rebateCollected: collected,
    collectionDate: collectedOn ? d(collectedOn) : null,
    notes,
  }
}

const REBATES: Row[] = [
  rebate("c-1", "2025-12-31", 9_000, 9_000, "2026-02-15", "[auto-accrual] term:termspend1"),
  rebate("c-1", "2026-03-31", 4_000, 1_500, "2026-04-20", "[auto-accrual] term:termspend1"),
  rebate("c-1", "2026-06-30", 6_000, 0, null, "[auto-accrual] term:termspend1"),
  rebate("c-1", "2026-06-30", -500, 0, null, "[auto-true-up] term:termspend1"),
  rebate("c-2", "2026-05-31", 2_500, 2_500, "2026-06-10", "[auto-volume-accrual] term:termvol1"),
  rebate("c-2", "2026-09-30", 1_200, 0, null, "manual adjustment"),
  rebate("c-2", "2027-03-31", 8_000, 0, null, "[auto-volume-accrual] term:termvol1"),
]

function contract(id: string): ReportDataContract {
  return {
    id,
    name: id,
    contractNumber: null,
    contractType: "usage",
    effectiveDate: d("2024-01-01"),
    expirationDate: d("2028-01-01"),
    totalValue: 0,
    vendor: { id: "v-1", name: "Stryker" },
    periods: [],
    rebates: REBATES.filter((r) => r.contractId === id),
  }
}

async function reportTotals(windowStart: Date, windowEnd: Date, now: Date) {
  const rows = await buildReportDataRows({
    contracts: [contract("c-1"), contract("c-2")],
    windowStart,
    windowEnd,
    computeSynthetic: async () => null,
    resolveCapital: async () => null,
    now,
  })
  return {
    earned: rows.reduce((s, r) => s + r.rebateEarnedCanonical, 0),
    collected: rows.reduce((s, r) => s + r.rebateCollectedCanonical, 0),
    outstanding: rows.reduce((s, r) => s + r.rebateOutstandingCanonical, 0),
  }
}

function byTypeTotals(windowStart: Date, windowEnd: Date, now: Date) {
  const { rangeStart, asOf } = reportEarnedWindow(windowStart, windowEnd, now)
  const buckets = bucketRebatesByTypeInWindow(REBATES, termTypeById, rangeStart, asOf)
  return {
    buckets,
    earned: buckets.reduce((s, b) => s + b.earned, 0),
    collected: buckets.reduce((s, b) => s + b.collected, 0),
    outstanding: buckets.reduce((s, b) => s + b.outstanding, 0),
  }
}

describe("By Rebate Type uses the Reports basis", () => {
  const ranges: Array<[string, string, string]> = [
    ["2026-01-01", "2026-06-30", "2026-12-04"],
    ["2026-04-01", "2026-12-04", "2026-12-04"],
    ["2025-01-01", "2026-12-04", "2026-12-04"],
    ["2026-09-01", "2026-12-04", "2026-12-04"],
  ]

  it.each(ranges)("totals for %s – %s equal the report rows for the same contracts", async (from, to, now) => {
    const report = await reportTotals(d(from), d(to), d(now))
    const byType = byTypeTotals(d(from), d(to), d(now))
    expect(byType.earned).toBeCloseTo(report.earned, 6)
    expect(byType.collected).toBeCloseTo(report.collected, 6)
    expect(byType.outstanding).toBeCloseTo(report.outstanding, 6)
    expect(byType.earned - byType.collected).toBeCloseTo(byType.outstanding, 6)
  })

  it("moves with the range and counts only in-window rows", () => {
    const h1 = byTypeTotals(d("2026-01-01"), d("2026-06-30"), d("2026-12-04"))
    const q3 = byTypeTotals(d("2026-07-01"), d("2026-12-04"), d("2026-12-04"))
    expect(h1.earned).toBe(4_000 + 6_000 - 500 + 2_500)
    expect(q3.earned).toBe(1_200)
    const spend = h1.buckets.find((b) => b.termType === "spend_rebate")!
    expect(spend.rowCount).toBe(3)
    expect(spend.contractCount).toBe(1)
    expect(spend.collected).toBe(1_500)
    expect(spend.inferred).toBe(false)
    expect(q3.buckets.map((b) => b.termType)).toEqual(["manual"])
    expect(q3.buckets[0].contractCount).toBe(1)
  })

  it("counts collections on earned rebates, not cash received in the range", () => {
    const totals = byTypeTotals(d("2026-01-01"), d("2026-03-31"), d("2026-12-04"))
    expect(totals.collected).toBe(1_500)
    expect(totals.collected).not.toBe(9_000 + 1_500)
  })

  it("never counts a period that has not ended", () => {
    const totals = byTypeTotals(d("2027-01-01"), d("2027-06-30"), d("2026-12-04"))
    expect(totals.buckets).toEqual([])
  })
})
