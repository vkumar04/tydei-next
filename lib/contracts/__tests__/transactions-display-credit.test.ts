import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  ledgerCollectionStatus,
  ledgerRowOutstanding,
  sumLedgerOutstanding,
  type PeriodRow,
} from "@/lib/contracts/transactions-display"
import {
  outstandingClause,
  presentOutstanding,
  sumOutstandingRebates,
} from "@/lib/contracts/rebate-outstanding"
import { formatExportDollars } from "@/lib/reports/export-formatters"

const TODAY = new Date("2026-12-01T12:00:00Z")
const ROOT = join(__dirname, "..", "..", "..")

const row = (overrides: Partial<PeriodRow>): PeriodRow => ({
  id: "r",
  periodStart: "2026-10-01",
  periodEnd: "2026-12-31",
  totalSpend: 0,
  rebateEarned: 0,
  rebateCollected: 0,
  tierAchieved: null,
  source: "rebate",
  collectionDate: null,
  ...overrides,
})

describe("per-row outstanding for a period that has not ended", () => {
  it("shows $0 for a collected row in the open period instead of −collected", () => {
    const r = row({ rebateEarned: 450, rebateCollected: 300, collectionDate: "2026-11-20" })
    expect(ledgerRowOutstanding(r, TODAY)).toBe(0)
  })

  it("shows $0 for an uncollected open-period remainder row", () => {
    expect(ledgerRowOutstanding(row({ rebateEarned: 150 }), TODAY)).toBe(0)
  })

  it("keeps a closed collected row at earned minus collected", () => {
    const r = row({
      periodStart: "2026-07-01",
      periodEnd: "2026-09-30",
      rebateEarned: 400,
      rebateCollected: 250,
      collectionDate: "2026-10-15",
    })
    expect(ledgerRowOutstanding(r, TODAY)).toBe(150)
  })

  it("keeps adjustment rows on the canonical per-row outstanding", () => {
    const open = row({ rebateEarned: -75 })
    const closed = row({ periodStart: "2026-01-01", periodEnd: "2026-06-30", rebateEarned: -75 })
    for (const adj of [open, closed]) {
      expect(ledgerCollectionStatus(adj, TODAY)).toBe("adjustment")
      expect(ledgerRowOutstanding(adj, TODAY)).toBe(
        sumOutstandingRebates(
          [{ payPeriodEnd: adj.periodEnd, rebateEarned: adj.rebateEarned, collectionDate: null, rebateCollected: 0 }],
          TODAY,
        ),
      )
    }
    expect(ledgerRowOutstanding(closed, TODAY)).toBe(-75)
  })
})

describe("a negative total is a credit", () => {
  const overpaid = [
    row({
      periodStart: "2026-01-01",
      periodEnd: "2026-06-30",
      rebateEarned: 1000,
      rebateCollected: 1400,
      collectionDate: "2026-08-01",
    }),
  ]

  it("presents the overpaid ledger as Credit (overpaid) with a positive magnitude", () => {
    const total = sumLedgerOutstanding(overpaid, TODAY)
    expect(total).toBe(-400)
    expect(presentOutstanding(total)).toEqual({
      kind: "credit",
      label: "Credit (overpaid)",
      magnitude: 400,
    })
  })

  it("presents a positive total as Outstanding and zero as settled", () => {
    expect(presentOutstanding(250)).toEqual({ kind: "due", label: "Outstanding", magnitude: 250 })
    expect(presentOutstanding(0.001).kind).toBe("settled")
  })

  it("words the statement as a credit, never a negative outstanding", () => {
    expect(outstandingClause(-400, formatExportDollars)).toBe(
      `with a ${formatExportDollars(400)} credit (overpaid)`,
    )
    expect(outstandingClause(-400, formatExportDollars)).not.toContain("still outstanding")
    expect(outstandingClause(250, formatExportDollars)).toBe(
      `with ${formatExportDollars(250)} still outstanding`,
    )
    expect(outstandingClause(0, formatExportDollars)).toBe("with nothing outstanding")
  })

  it("the vendor statement, summary card and period picker route through the presenter", () => {
    const src = (p: string) => readFileSync(join(ROOT, p), "utf8")
    expect(src("app/api/reports/pdf/route.ts")).toContain("outstandingClause(")
    expect(src("app/api/reports/pdf/route.ts")).not.toContain("still outstanding.`")
    expect(src("components/contracts/contract-transactions.tsx")).toContain(
      "presentOutstanding(totalOutstanding)",
    )
    expect(src("components/contracts/transactions/_transaction-dialog.tsx")).toContain(
      "presentOutstanding(ledgerRowOutstanding(r))",
    )
  })
})
