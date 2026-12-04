import { describe, expect, it, vi } from "vitest"

const tables: string[][][] = []
const heads: string[][][] = []

vi.mock("jspdf-autotable", () => ({
  default: vi.fn((_doc: unknown, opts: { body: string[][]; head?: string[][] }) => {
    tables.push(opts.body)
    heads.push(opts.head ?? [])
  }),
}))

import {
  generateReportPerformancePDF,
  sumReportPeriods,
} from "@/lib/pdf/report-performance"

const period = (start: string, end: string, spend: number, earned: number, collected: number) => ({
  periodStart: start,
  periodEnd: end,
  totalSpend: spend,
  totalVolume: 0,
  rebateEarned: earned,
  rebateCollected: collected,
  paymentExpected: 0,
  paymentActual: 0,
  tierAchieved: 1,
})

describe("contract performance PDF", () => {
  it("prints a TOTAL row equal to the sum of the period rows, not a lifetime figure", () => {
    tables.length = 0
    const periods = [
      period("2026-10-01", "2026-10-31", 1_000, 10, 0),
      period("2026-11-01", "2026-11-30", 2_000, 20, 10),
      period("2026-12-01", "2026-12-03", 500, 0, 20),
    ]
    generateReportPerformancePDF({
      entityName: "Lighthouse",
      reportType: "usage",
      dateFrom: "2026-10-01",
      dateTo: "2026-12-03",
      contracts: [
        {
          id: "c-1",
          name: "Arthrex",
          contractNumber: null,
          vendor: "Arthrex",
          contractType: "tie_in",
          effectiveDate: "2025-01-01",
          expirationDate: "2027-12-31",
          totalValue: 1_000_000,
          rebateEarnedCanonical: 99_999,
          rebateCollectedCanonical: 99_999,
          marginCanonical: 0,
          periods,
        },
      ],
    })
    const [summary, detail] = tables
    expect(summary).toContainEqual(["Contract Number", "—"])
    expect(summary).toContainEqual(["Type", "Tie-In"])
    const total = detail[detail.length - 1]
    expect(total[0]).toBe("TOTAL")
    expect(total).toEqual(["TOTAL", "$3,500", "$30", "$30"])
    expect(sumReportPeriods(periods)).toMatchObject({
      totalSpend: 3_500,
      rebateEarned: 30,
      rebateCollected: 30,
    })
  })

  it.each(["usage", "service", "capital", "tie_in"] as const)(
    "%s: prints no volume, payment, variance or running balance columns (x-report-dead-columns)",
    (reportType) => {
      tables.length = 0
      heads.length = 0
      generateReportPerformancePDF({
        entityName: "Lighthouse",
        reportType,
        dateFrom: "2026-01-01",
        dateTo: "2026-12-03",
        contracts: [
          {
            id: "c-1",
            name: "MAKO",
            contractNumber: null,
            vendor: "Stryker",
            contractType: reportType,
            effectiveDate: "2025-01-01",
            expirationDate: "2027-12-31",
            totalValue: 1_000_000,
            rebateEarnedCanonical: 30,
            rebateCollectedCanonical: 30,
            marginCanonical: 0,
            periods: [period("2026-10-01", "2026-10-31", 1_000, 10, 5)],
          },
        ],
      })
      const head = heads[1]![0]!
      expect(head).toEqual(["Period", "Spend", "Rebate Earned", "Collected on Earned"])
    },
  )
})
